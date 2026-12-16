"""In-browser Python runner and line-aware grading harness.

This file is executed inside the Pyodide Web Worker, and can also be imported
by the native test-suite. It receives a JSON payload and returns JSON. User
code is compiled with a dedicated filename so tracebacks and executed-line
tracking map back to the learner's editor.
"""

from __future__ import annotations

import ast
import base64
import builtins
import contextlib
import io
import json
import linecache
import math
import os
import re
import shutil
import sys
import time
import traceback
import warnings
from pathlib import Path


USER_FILENAME = "<submission>"
OUTPUT_LIMIT = 20_000
STDERR_LIMIT = 8_000
MAX_FIGURES = 4
WORKDIR = Path(os.environ.get("MECH_PY_WORKDIR", "/work"))

os.environ.setdefault("MPLBACKEND", "Agg")
warnings.filterwarnings("ignore", message=".*non-interactive.*")


ERROR_HINTS = {
    "NameError": "变量名或函数名可能拼错了，或者在使用前还没有赋值。",
    "TypeError": "值的类型不匹配。检查是否把文字、数字和列表混在一起运算。",
    "ValueError": "函数收到了不合适的值。检查数据格式、列名或转换对象。",
    "ZeroDivisionError": "除数为 0。检查分母是否可能来自空数据或未赋值的变量。",
    "IndexError": "下标超出了范围。列表和数组的编号从 0 开始。",
    "KeyError": "列名或字典键不存在。检查大小写、空格和中英文标点。",
    "FileNotFoundError": "文件路径不对。练习数据在 data/ 下，输出写到 outputs/ 下。",
    "ModuleNotFoundError": "本站预置 numpy、pandas、matplotlib 和 openpyxl；请检查 import 拼写，或避免使用其他第三方库。",
    "AttributeError": "对象没有这个属性或方法。检查变量类型，例如 DataFrame 才有 .groupby()。",
    "IndentationError": "缩进不一致。Python 用缩进表示代码块，通常统一用 4 个空格。",
    "SyntaxError": "语法不完整。检查括号、引号、冒号和中英文标点。",
    "SystemExit": "练习代码里不要调用 sys.exit() 或 exit()。",
    "MemoryError": "数据太大，浏览器内存不足。先缩小数据范围再试。",
}


def _unsupported_input(*_args, **_kwargs):
    raise RuntimeError("本站在练习中不支持 input()。请直接把已知数据赋值给变量。")


builtins.input = _unsupported_input


class LimitedBuffer(io.TextIOBase):
    """A print sink with a hard size cap, so runaway printing stays cheap."""

    def __init__(self, limit: int):
        super().__init__()
        self.limit = limit
        self.parts: list[str] = []
        self.size = 0
        self.truncated = False

    @property
    def encoding(self) -> str:
        return "utf-8"

    def writable(self) -> bool:
        return True

    def isatty(self) -> bool:
        return False

    def write(self, text) -> int:
        if not isinstance(text, str):
            text = str(text)
        remaining = self.limit - self.size
        if remaining > 0:
            piece = text[:remaining]
            self.parts.append(piece)
            self.size += len(piece)
        if len(text) > max(remaining, 0):
            self.truncated = True
        return len(text)

    def flush(self) -> None:
        return None

    def getvalue(self) -> str:
        return "".join(self.parts)


class _UserTracer:
    """Records which source lines actually ran, only for the learner's code."""

    def __init__(self) -> None:
        self.lines: set[int] = set()

    def __call__(self, frame, event, _arg):
        if frame.f_code.co_filename != USER_FILENAME:
            return None
        if event == "line":
            self.lines.add(frame.f_lineno)
        return self


class _MissingName(Exception):
    pass


def _friendly_hint(error_type: str) -> str:
    return ERROR_HINTS.get(error_type, "查看错误类型和报错行，先修复这一行再继续。")


def _line_text(source_lines: list[str], line: int | None) -> str | None:
    if not line or line < 1 or line > len(source_lines):
        return None
    return source_lines[line - 1].strip()[:180]


def _register_source(source: str) -> list[str]:
    lines = source.splitlines()
    linecache.cache[USER_FILENAME] = (
        len(source),
        None,
        [f"{line}\n" for line in lines],
        USER_FILENAME,
    )
    return lines


def _collect_line_maps(tree: ast.AST) -> tuple[dict[str, list[int]], dict[str, list[int]]]:
    """Index assignments, definitions, imports, and calls by line number."""

    assignments: dict[str, list[int]] = {}
    calls: dict[str, list[int]] = {}

    def add(bucket: dict[str, list[int]], name: str, line: int) -> None:
        bucket.setdefault(name, []).append(line)

    for node in ast.walk(tree):
        if isinstance(node, (ast.Assign, ast.AnnAssign, ast.AugAssign)):
            targets = node.targets if isinstance(node, ast.Assign) else [node.target]
            for target in targets:
                for child in ast.walk(target):
                    if isinstance(child, ast.Name):
                        add(assignments, child.id, node.lineno)
        elif isinstance(node, (ast.For, ast.AsyncFor)):
            for child in ast.walk(node.target):
                if isinstance(child, ast.Name):
                    add(assignments, child.id, node.lineno)
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            add(assignments, node.name, node.lineno)
        elif isinstance(node, ast.Import):
            for alias in node.names:
                add(assignments, alias.asname or alias.name.split(".")[0], node.lineno)
        elif isinstance(node, ast.ImportFrom):
            for alias in node.names:
                if alias.name != "*":
                    add(assignments, alias.asname or alias.name, node.lineno)

        if isinstance(node, ast.Call):
            function = node.func
            if isinstance(function, ast.Attribute):
                add(calls, function.attr, node.lineno)
                try:
                    receiver = ast.unparse(function.value)
                except Exception:
                    receiver = ""
                if receiver:
                    add(calls, f"{receiver}.{function.attr}", node.lineno)
            elif isinstance(function, ast.Name):
                add(calls, function.id, node.lineno)

    return assignments, calls


def _resolve_line(
    targets: list[str],
    assignments: dict[str, list[int]],
    calls: dict[str, list[int]],
    executed: set[int],
) -> int | None:
    for target in targets:
        if not isinstance(target, str) or not target:
            continue
        candidates: list[int] = []
        if target in calls:
            candidates = calls[target]
        elif "." in target:
            candidates = calls.get(target.rsplit(".", 1)[-1], [])
        elif target in assignments:
            candidates = assignments[target]
        if not candidates:
            continue
        ran = [line for line in candidates if line in executed]
        return max(ran or candidates)
    return None


def _close_figures() -> None:
    pyplot = sys.modules.get("matplotlib.pyplot")
    if pyplot is None:
        return
    try:
        pyplot.close("all")
    except Exception:
        pass


def _capture_figures() -> tuple[list[dict[str, str]], str | None]:
    pyplot = sys.modules.get("matplotlib.pyplot")
    if pyplot is None:
        return [], None
    figures: list[dict[str, str]] = []
    note = None
    try:
        numbers = list(pyplot.get_fignums())
        if len(numbers) > MAX_FIGURES:
            note = f"本次运行生成了 {len(numbers)} 张图，只展示前 {MAX_FIGURES} 张。"
        for number in numbers[:MAX_FIGURES]:
            figure = pyplot.figure(number)
            buffer = io.BytesIO()
            figure.savefig(buffer, format="png", bbox_inches="tight", dpi=110)
            encoded = base64.b64encode(buffer.getvalue()).decode("ascii")
            figures.append({"mime": "image/png", "data": encoded})
    except Exception as exc:  # pragma: no cover - defensive around user figures
        note = f"图表导出失败：{type(exc).__name__}: {exc}"
    return figures, note


def _safe_plain(value):
    """Convert numpy / pandas values into JSON-friendly Python values."""

    try:
        import numpy as np

        if isinstance(value, np.generic):
            return value.item()
        if isinstance(value, np.ndarray):
            return value.tolist()
    except Exception:
        pass

    try:
        import pandas as pd

        if isinstance(value, (pd.Series, pd.Index)):
            return value.tolist()
        if isinstance(value, pd.DataFrame):
            return value.to_dict(orient="list")
    except Exception:
        pass

    if isinstance(value, tuple):
        return [_safe_plain(item) for item in value]
    if isinstance(value, list):
        return [_safe_plain(item) for item in value]
    if isinstance(value, dict):
        return {str(key): _safe_plain(item) for key, item in value.items()}
    if value is None or isinstance(value, (bool, int, float, str)):
        return value
    return repr(value)


def _format_value(value, limit: int = 180) -> str:
    plain = _safe_plain(value)
    if isinstance(plain, float):
        if math.isnan(plain):
            text = "nan"
        elif math.isinf(plain):
            text = "inf" if plain > 0 else "-inf"
        else:
            text = f"{plain:.6g}"
    else:
        try:
            text = json.dumps(plain, ensure_ascii=False)
        except Exception:
            text = repr(plain)
    if len(text) > limit:
        text = text[: limit - 1] + "…"
    return text


def _is_sequence(value) -> bool:
    return isinstance(value, (list, tuple))


def _close_scalar(actual, expected, tol: float) -> bool:
    if isinstance(actual, bool) or isinstance(expected, bool):
        return actual == expected
    if isinstance(actual, (int, float)) and isinstance(expected, (int, float)):
        if math.isnan(actual) or math.isnan(expected):
            return False
        return math.isclose(float(actual), float(expected), rel_tol=0.0, abs_tol=float(tol))
    return actual == expected


def _close_compare(actual, expected, tol: float):
    """Recursively compare scalars or arrays with an absolute tolerance."""

    if _is_sequence(actual) or _is_sequence(expected):
        if not (_is_sequence(actual) and _is_sequence(expected)):
            return False, "一个值是数组，另一个不是。"
        if len(actual) != len(expected):
            return False, f"数组长度是 {len(actual)}，期望长度 {len(expected)}。"
        for index, (left, right) in enumerate(zip(actual, expected)):
            ok, detail = _close_compare(left, right, tol)
            if not ok:
                return False, f"第 {index + 1} 项不匹配：{detail}".strip()
        return True, ""
    return _close_scalar(actual, expected, tol), ""


def _equal_compare(actual, expected):
    if _is_sequence(actual) or _is_sequence(expected):
        if not (_is_sequence(actual) and _is_sequence(expected)):
            return False, "一个值是数组，另一个不是。"
        if len(actual) != len(expected):
            return False, f"数组长度是 {len(actual)}，期望长度 {len(expected)}。"
        for index, (left, right) in enumerate(zip(actual, expected)):
            ok, detail = _equal_compare(left, right)
            if not ok:
                return False, f"第 {index + 1} 项不匹配：{detail}".strip()
        return True, ""
    if isinstance(actual, bool) != isinstance(expected, bool):
        return False, ""
    return actual == expected, ""


def _compare(op: str, actual, expected, tolerance) -> tuple[bool, str]:
    actual = _safe_plain(actual)
    expected = _safe_plain(expected)
    if op == "close":
        passed, detail = _close_compare(actual, expected, float(tolerance))
        return passed, detail
    if op == "equal":
        return _equal_compare(actual, expected)
    if op == "contains":
        if isinstance(actual, str):
            passed = str(expected) in actual
        elif isinstance(actual, dict):
            passed = expected in actual
        elif isinstance(actual, (list, tuple, set)):
            passed = expected in actual
        else:
            passed = str(expected) in str(actual)
        return passed, ""
    if op == "regex":
        try:
            return re.search(str(expected), str(actual)) is not None, ""
        except re.error as exc:
            return False, f"正则表达式无效：{exc}"
    if op == "truthy":
        try:
            return bool(actual), ""
        except Exception as exc:
            return False, f"无法判断真假：{exc}"
    if op == "length":
        try:
            return len(actual) == int(expected), f"长度是 {len(actual)}，期望 {expected}。"
        except Exception as exc:
            return False, f"无法读取长度：{exc}"
    return False, f"不支持的比较方式：{op}"


def _failure_message(op: str, actual, expected, tolerance) -> str:
    shown_actual = _format_value(actual)
    shown_expected = _format_value(expected)
    if op == "close":
        return f"实际为 {shown_actual}，期望 {shown_expected}（允许误差 ±{float(tolerance):g}）"
    if op == "truthy":
        return "这个条件当前不成立。"
    if op == "length":
        return f"长度是 {len(actual)}，期望 {expected}。"
    if op == "contains":
        return f"实际内容里没有找到 {shown_expected}。"
    if op == "regex":
        return f"实际内容没有匹配 {shown_expected}。"
    return f"实际为 {shown_actual}，期望为 {shown_expected}。"


def _lookup_namespace(ns: dict, name: str):
    if name not in ns:
        raise _MissingName(f"没有找到变量 `{name}`。检查变量名拼写、缩进，或是否忘了给它赋值。")
    return ns[name]


def _evaluate_file_check(check: dict) -> tuple[bool, str, str | None]:
    raw_path = str(check.get("path") or "")
    if not raw_path:
        return False, "检查配置缺少文件路径。", None
    work = Path.cwd().resolve()
    target = Path(raw_path)
    if not target.is_absolute():
        target = work / target
    try:
        resolved = target.resolve()
        resolved.relative_to(work)
    except (OSError, ValueError):
        return False, "检查的文件必须位于练习工作目录内。", None
    if not resolved.exists():
        return False, f"没有找到文件 `{raw_path}`。确认 savefig / to_csv / to_excel 的路径和文件名。", None
    if resolved.is_dir():
        return False, f"`{raw_path}` 是一个目录，不是文件。", None
    size = resolved.stat().st_size
    min_bytes = int(check.get("min_bytes") or 1)
    if size < min_bytes:
        return False, f"文件已生成，但只有 {size} 字节，内容可能不完整（至少应有 {min_bytes} 字节）。", None
    return True, f"已生成 `{raw_path}`（{size} 字节）", None


def _evaluate_check(
    check: dict,
    ns: dict,
    stdout_text: str,
    source_lines: list[str],
    assignments: dict[str, list[int]],
    calls: dict[str, list[int]],
    executed: set[int],
) -> dict:
    check_type = check.get("type", "expr")
    op = check.get("op", "equal")
    label = check.get("label") or check.get("id") or "检查项"
    expected = check.get("expected", check.get("value"))
    tolerance = check.get("tol", 1e-6)
    default_targets: list[str] = []
    if check_type == "var":
        default_targets = [check.get("name", "")]
    elif check_type == "stdout":
        default_targets = ["print"]
    elif check_type == "file":
        default_targets = []
    targets = check.get("targets") or default_targets

    detail = ""
    passed = False
    missing = False
    actual = None

    try:
        if check_type == "var":
            actual = _lookup_namespace(ns, check.get("name", ""))
            passed, detail = _compare(op, actual, expected, tolerance)
        elif check_type == "expr":
            expression = check.get("expr") or ""
            actual = eval(compile(expression, "<check>", "eval"), ns)  # noqa: S307
            passed, detail = _compare(op, actual, expected, tolerance)
        elif check_type == "stdout":
            actual = stdout_text
            passed, detail = _compare(op, actual, expected, tolerance)
        elif check_type == "file":
            passed, detail, _ = _evaluate_file_check(check)
        else:
            detail = f"不支持的检查类型：{check_type}"
    except _MissingName as exc:
        missing = True
        detail = str(exc)
    except NameError as exc:
        detail = f"表达式里有还没定义的变量：{exc}"
    except Exception as exc:
        detail = f"无法计算这个检查项：{type(exc).__name__}: {exc}"

    line = None
    if not passed:
        if check_type == "var" and missing:
            line = None
        else:
            line = _resolve_line(targets, assignments, calls, executed)

    message = "通过"
    if not passed:
        if check_type == "file":
            message = detail
        elif missing or detail.startswith("表达式") or detail.startswith("无法计算"):
            message = detail
        else:
            message = _failure_message(op, actual, expected, tolerance)
            if detail:
                message = f"{message} {detail}".strip()

    return {
        "id": check.get("id"),
        "label": label,
        "passed": bool(passed),
        "message": message,
        "hint": check.get("hint") or "",
        "line": line,
        "lineText": _line_text(source_lines, line) if not passed else None,
    }


def _syntax_error(exc: SyntaxError, source_lines: list[str]) -> dict:
    error_type = type(exc).__name__
    return {
        "type": error_type,
        "message": exc.msg or str(exc),
        "hint": _friendly_hint(error_type),
        "line": exc.lineno,
        "column": exc.offset,
        "lineText": (exc.text or _line_text(source_lines, exc.lineno) or "").strip(),
        "traceback": f"{error_type}: {exc.msg}",
    }


def _runtime_error(exc: BaseException, source_lines: list[str]) -> dict:
    error_type = type(exc).__name__
    extracted = traceback.extract_tb(exc.__traceback__)
    user_frames = [frame for frame in extracted if frame.filename == USER_FILENAME]
    line = user_frames[-1].lineno if user_frames else None
    try:
        error_only = "".join(traceback.format_exception_only(type(exc), exc)).strip()
    except Exception:
        error_only = f"{error_type}: {exc}"
    if user_frames:
        trace_text = "Traceback (most recent call last):\n" + "".join(traceback.format_list(user_frames)) + error_only
    else:
        trace_text = error_only
    return {
        "type": error_type,
        "message": str(exc) or error_type,
        "hint": _friendly_hint(error_type),
        "line": line,
        "column": None,
        "lineText": _line_text(source_lines, line),
        "traceback": trace_text,
    }


def _reset_outputs() -> None:
    os.chdir(WORKDIR)
    outputs = WORKDIR / "outputs"
    if outputs.exists():
        shutil.rmtree(outputs, ignore_errors=True)
    outputs.mkdir(parents=True, exist_ok=True)


def _result(
    *,
    status: str,
    stdout: str,
    stderr: str,
    stdout_truncated: bool,
    stderr_truncated: bool,
    figures: list,
    checks: list,
    total: int,
    error: dict | None,
    started: float,
) -> dict:
    passed = sum(1 for item in checks if item.get("passed"))
    return {
        "status": status,
        "stdout": stdout,
        "stderr": stderr,
        "stdout_truncated": bool(stdout_truncated),
        "stderr_truncated": bool(stderr_truncated),
        "figures": figures,
        "checks": checks,
        "passed": passed,
        "total": total,
        "all_passed": status == "success" and total > 0 and passed == total,
        "error": error,
        "duration_ms": int(round((time.perf_counter() - started) * 1000)),
    }


def run_submission(payload_json: str) -> str:
    """Execute one learner submission and grade it. Always returns JSON."""

    started = time.perf_counter()
    payload = json.loads(payload_json)
    code = str(payload.get("code") or "")
    checks = payload.get("checks") or []
    source_lines = _register_source(code)
    total = len(checks)
    stdout_buffer = LimitedBuffer(OUTPUT_LIMIT)
    stderr_buffer = LimitedBuffer(STDERR_LIMIT)
    executed: set[int] = set()
    assignments: dict[str, list[int]] = {}
    calls: dict[str, list[int]] = {}
    figures: list[dict[str, str]] = []

    _close_figures()
    try:
        _reset_outputs()
    except OSError as exc:
        error = {
            "type": "OSError",
            "message": f"无法准备工作目录：{exc}",
            "hint": "请刷新页面后重试。",
            "line": None,
            "column": None,
            "lineText": None,
            "traceback": "",
        }
        return json.dumps(
            _result(
                status="runtime_error",
                stdout="",
                stderr="",
                stdout_truncated=False,
                stderr_truncated=False,
                figures=[],
                checks=[],
                total=total,
                error=error,
                started=started,
            ),
            ensure_ascii=False,
        )

    try:
        tree = ast.parse(code, filename=USER_FILENAME, mode="exec")
        code_object = compile(tree, USER_FILENAME, "exec")
        assignments, calls = _collect_line_maps(tree)
    except SyntaxError as exc:
        figures, figure_note = _capture_figures()
        if figure_note:
            stderr_buffer.write(figure_note)
        return json.dumps(
            _result(
                status="syntax_error",
                stdout="",
                stderr=stderr_buffer.getvalue(),
                stdout_truncated=False,
                stderr_truncated=stderr_buffer.truncated,
                figures=figures,
                checks=[],
                total=total,
                error=_syntax_error(exc, source_lines),
                started=started,
            ),
            ensure_ascii=False,
        )

    namespace = {"__name__": "__main__", "__doc__": None}
    runtime_exc: BaseException | None = None
    tracer = _UserTracer()
    with contextlib.redirect_stdout(stdout_buffer), contextlib.redirect_stderr(stderr_buffer):
        sys.settrace(tracer)
        try:
            exec(code_object, namespace)  # noqa: S102
        except BaseException as exc:  # SystemExit is learner-visible here
            runtime_exc = exc
        finally:
            sys.settrace(None)

    executed = tracer.lines
    stdout_text = stdout_buffer.getvalue()
    stderr_text = stderr_buffer.getvalue()
    check_results: list[dict] = []
    status = "success"
    error = None

    if runtime_exc is not None:
        status = "runtime_error"
        error = _runtime_error(runtime_exc, source_lines)
    else:
        for check in checks:
            if not isinstance(check, dict):
                continue
            check_results.append(
                _evaluate_check(
                    check,
                    namespace,
                    stdout_text,
                    source_lines,
                    assignments,
                    calls,
                    executed,
                )
            )

    figures, figure_note = _capture_figures()
    if figure_note:
        stderr_text = f"{stderr_text}\n{figure_note}".strip() if stderr_text else figure_note
        if len(stderr_text) > STDERR_LIMIT:
            stderr_buffer.truncated = True
            stderr_text = stderr_text[:STDERR_LIMIT]
    _close_figures()

    return json.dumps(
        _result(
            status=status,
            stdout=stdout_text,
            stderr=stderr_text,
            stdout_truncated=stdout_buffer.truncated,
            stderr_truncated=stderr_buffer.truncated,
            figures=figures,
            checks=check_results,
            total=total,
            error=error,
            started=started,
        ),
        ensure_ascii=False,
    )
