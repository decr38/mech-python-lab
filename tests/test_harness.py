"""Native test-suite for the browser grading harness.

It runs every reference solution against its real check configuration, plus
targeted tests for syntax/runtime errors, line-linked feedback, output caps,
and the blocked input() helper. Run from the project root:

    python tests/test_harness.py
"""

from __future__ import annotations

import json
import os
import shutil
import sys
import unittest
import atexit
import importlib.util
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
# Some CI sandboxes make the system temp directory read-only. A workspace-local
# temp directory keeps this test runnable there.
(ROOT / "tests").mkdir(exist_ok=True)
WORKDIR = ROOT / "tests" / ".harness-work"
shutil.rmtree(WORKDIR, ignore_errors=True)
WORKDIR.mkdir(parents=True, exist_ok=True)
shutil.copytree(ROOT / "data", WORKDIR / "data")
os.environ["MECH_PY_WORKDIR"] = str(WORKDIR)
sys.path.insert(0, str(ROOT / "js"))

import harness  # noqa: E402


def _cleanup_workdir() -> None:
    try:
        os.chdir(ROOT)
    except OSError:
        pass
    shutil.rmtree(WORKDIR, ignore_errors=True)


atexit.register(_cleanup_workdir)


def run(code: str, checks: list[dict] | None = None) -> dict:
    payload = {"code": code, "checks": checks or []}
    return json.loads(harness.run_submission(json.dumps(payload, ensure_ascii=False)))


class HarnessTests(unittest.TestCase):
    def test_reference_solutions_pass_all_checks(self) -> None:
        manifest = json.loads((ROOT / "content" / "course.json").read_text(encoding="utf-8"))
        failures: list[str] = []
        for module in manifest["modules"]:
            exercise = json.loads(
                (ROOT / "content" / module["exercise"]).read_text(encoding="utf-8")
            )
            if "matplotlib" in exercise.get("packages", []) and importlib.util.find_spec("matplotlib") is None:
                print(
                    f"  {module['id']:<20} SKIP in native env (matplotlib is covered by the browser E2E test)"
                )
                continue
            result = run(exercise["solution"], exercise["checks"])
            if result["status"] != "success" or not result["all_passed"]:
                bad = [
                    f"{item['label']}: {item['message']} (line {item['line']})"
                    for item in result["checks"]
                    if not item["passed"]
                ]
                failures.append(
                    f"{module['id']} status={result['status']} "
                    f"error={result.get('error')} failures={bad}"
                )
            print(
                f"  {module['id']:<20} {result['passed']}/{result['total']} checks"
                f" · {len(result['figures'])} figure(s) · {result['duration_ms']} ms"
            )
        self.assertEqual(failures, [], "\n".join(failures))

    def test_practice_bank_solutions_pass_checks(self) -> None:
        bank = json.loads((ROOT / "content" / "practice" / "bank.json").read_text(encoding="utf-8"))
        grading = json.loads((ROOT / "content" / "practice" / "grading.json").read_text(encoding="utf-8"))
        failures: list[str] = []
        for question in bank:
            config = grading[question["id"]]
            if "matplotlib" in config.get("packages", []) and importlib.util.find_spec("matplotlib") is None:
                print(f"  {question['id']:<28} SKIP in native env (covered by the browser E2E test)")
                continue
            code = config.get("solution", question["solution"])
            result = run(code, config["checks"])
            if result["status"] != "success" or not result["all_passed"]:
                bad = [
                    f"{item['label']}: {item['message']} (line {item['line']})"
                    for item in result["checks"]
                    if not item["passed"]
                ]
                failures.append(
                    f"{question['id']} status={result['status']} "
                    f"error={result.get('error')} failures={bad}"
                )
            print(
                f"  {question['id']:<28} {result['passed']}/{result['total']} checks"
                f" · {result['duration_ms']} ms"
            )
        self.assertEqual(failures, [], "\n".join(failures))

    def test_syntax_error_reports_line(self) -> None:
        result = run("a = 1\nb = 2\nif True\n    c = 3\n", [])
        self.assertEqual(result["status"], "syntax_error")
        self.assertIsNotNone(result["error"])
        self.assertEqual(result["error"]["line"], 3)
        self.assertIn("SyntaxError", result["error"]["type"])
        self.assertEqual(result["checks"], [])

    def test_runtime_error_reports_user_line(self) -> None:
        result = run("a = 2\nb = a / 0\nprint('never')\n", [])
        self.assertEqual(result["status"], "runtime_error")
        self.assertEqual(result["error"]["line"], 2)
        self.assertIn("ZeroDivisionError", result["error"]["type"])
        self.assertIn('b = a / 0', result["error"]["traceback"])
        self.assertEqual(result["total"], 0)

    def test_wrong_variable_reports_assignment_line(self) -> None:
        checks = [
            {
                "id": "b",
                "label": "b 应该是 4",
                "type": "var",
                "name": "b",
                "op": "close",
                "expected": 4,
                "tol": 0.0,
                "hint": "重新算 b",
            }
        ]
        result = run("a = 1\nb = a + 2\n", checks)
        self.assertEqual(result["status"], "success")
        self.assertFalse(result["all_passed"])
        check = result["checks"][0]
        self.assertFalse(check["passed"])
        self.assertEqual(check["line"], 2)
        self.assertEqual(check["lineText"], "b = a + 2")
        self.assertEqual(check["hint"], "重新算 b")

    def test_missing_variable_is_friendly(self) -> None:
        checks = [{"id": "x", "label": "x", "type": "var", "name": "x", "op": "equal", "expected": 1}]
        result = run("y = 1\n", checks)
        check = result["checks"][0]
        self.assertFalse(check["passed"])
        self.assertIn("没有找到变量", check["message"])
        self.assertIsNone(check["line"])

    def test_stdout_failure_points_to_print(self) -> None:
        checks = [
            {
                "id": "out",
                "label": "打印 world",
                "type": "stdout",
                "op": "contains",
                "expected": "world",
            }
        ]
        result = run("print('hello')\n", checks)
        check = result["checks"][0]
        self.assertFalse(check["passed"])
        self.assertEqual(check["line"], 1)
        self.assertIn("world", check["message"])

    def test_numpy_array_check_and_mask_error(self) -> None:
        code = (
            "import numpy as np\n"
            "x = np.array([1.0, 2.0, 2.5])\n"
            "big = x[x > 2.2]\n"
        )
        checks = [
            {
                "id": "big",
                "label": "big",
                "type": "var",
                "name": "big",
                "op": "close",
                "expected": [2.5],
                "tol": 1e-9,
            }
        ]
        result = run(code, checks)
        self.assertTrue(result["all_passed"], result)

        code_bad = (
            "import numpy as np\n"
            "x = np.array([1.0, 2.0, 3.0])\n"
            "y = x[x > 0.5] and x[x < 3.5]\n"
        )
        failed = run(code_bad, [])
        self.assertEqual(failed["status"], "runtime_error")
        self.assertEqual(failed["error"]["line"], 3)
        self.assertEqual(failed["error"]["type"], "ValueError")

    def test_output_is_capped(self) -> None:
        result = run("for i in range(30000):\n    print('x' * 10)\n", [])
        self.assertEqual(result["status"], "success")
        self.assertTrue(result["stdout_truncated"])
        self.assertLessEqual(len(result["stdout"]), harness.OUTPUT_LIMIT)

    def test_input_is_blocked(self) -> None:
        result = run("name = input('name? ')\n", [])
        self.assertEqual(result["status"], "runtime_error")
        self.assertIn("input()", result["error"]["message"])

    def test_file_check_reports_missing_output(self) -> None:
        checks = [
            {
                "id": "file",
                "label": "生成结果文件",
                "type": "file",
                "path": "outputs/missing.txt",
                "min_bytes": 1,
            }
        ]
        result = run("x = 1\n", checks)
        check = result["checks"][0]
        self.assertFalse(check["passed"])
        self.assertIn("没有找到文件", check["message"])

    def test_outputs_are_cleared_between_runs(self) -> None:
        checks = [
            {
                "id": "file",
                "label": "生成结果文件",
                "type": "file",
                "path": "outputs/only_once.txt",
                "min_bytes": 1,
            }
        ]
        first = run("from pathlib import Path\nPath('outputs/only_once.txt').write_text('x')\n", checks)
        self.assertTrue(first["all_passed"], first)
        second = run("x = 1\n", checks)
        self.assertFalse(second["checks"][0]["passed"])

    def test_receiver_specific_line_mapping(self) -> None:
        # Use tiny stand-ins so this line-mapping test works without matplotlib.
        code = (
            "class Axis:\n"
            "    def __init__(self):\n"
            "        self.label = ''\n"
            "    def set_xlabel(self, value):\n"
            "        self.label = value\n"
            "    def get_xlabel(self):\n"
            "        return self.label\n"
            "axes = [Axis(), Axis()]\n"
            "axes[0].set_xlabel('wrong')\n"
            "axes[1].set_xlabel('right')\n"
        )
        checks = [
            {
                "id": "label",
                "label": "左图横轴",
                "type": "expr",
                "expr": "axes[0].get_xlabel()",
                "op": "equal",
                "expected": "left",
                "targets": ["axes[0].set_xlabel", "axes"],
            }
        ]
        result = run(code, checks)
        self.assertFalse(result["checks"][0]["passed"])
        self.assertEqual(result["checks"][0]["line"], 9)


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    unittest.main(verbosity=2)
