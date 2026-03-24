from __future__ import annotations

import ast
import operator
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from math import exp
from typing import Iterable

import numpy as np


@dataclass
class FitResult:
    model: str
    formula: str
    r2: float
    coefficients: list[float]
    points_used: int
    predicted_y: float | None
    curve: list[dict[str, float]]


DECIMAL_OPERATORS = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
}


def evaluate_decimal_expression(value_text: str) -> Decimal:
    source = value_text.strip()
    try:
        expression = ast.parse(source, mode="eval")
    except SyntaxError as exc:
        raise ValueError("Invalid numeric expression.") from exc

    def walk(node: ast.AST) -> Decimal:
        if isinstance(node, ast.Expression):
            return walk(node.body)
        if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
            segment = ast.get_source_segment(source, node)
            if segment is None:
                return Decimal(str(node.value))
            return Decimal(segment)
        if isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.UAdd, ast.USub)):
            operand = walk(node.operand)
            return operand if isinstance(node.op, ast.UAdd) else -operand
        if isinstance(node, ast.BinOp) and type(node.op) in DECIMAL_OPERATORS:
            left = walk(node.left)
            right = walk(node.right)
            if isinstance(node.op, ast.Div) and right == 0:
                raise ValueError("Division by zero is not allowed.")
            return DECIMAL_OPERATORS[type(node.op)](left, right)
        raise ValueError("Only numbers, parentheses, and + - * / are supported.")

    try:
        return walk(expression)
    except (InvalidOperation, ZeroDivisionError) as exc:
        raise ValueError("Invalid numeric expression.") from exc


def normalize_decimal_text(value_text: str) -> str:
    return str(evaluate_decimal_expression(value_text))


def parse_value(value_text: str | None, value_type: str) -> float | None:
    if value_text is None:
        return None
    if value_type == "bool":
        return 1.0 if value_text == "1" else 0.0
    try:
        return float(evaluate_decimal_expression(value_text))
    except (InvalidOperation, ValueError):
        return None


def display_decimal(value_text: str | None) -> str:
    if value_text is None or value_text == "":
        return ""
    try:
        decimal_value = evaluate_decimal_expression(value_text)
    except (InvalidOperation, ValueError):
        return value_text
    normalized = format(decimal_value.normalize(), "f")
    if "." in normalized:
        normalized = normalized.rstrip("0").rstrip(".")
    if normalized in {"-0", ""}:
        return "0"
    return normalized


def pearson_correlation(pairs: Iterable[tuple[float, float]]) -> float | None:
    pair_list = list(pairs)
    if len(pair_list) < 2:
        return None
    xs = np.array([x for x, _ in pair_list], dtype=float)
    ys = np.array([y for _, y in pair_list], dtype=float)
    if np.std(xs) == 0 or np.std(ys) == 0:
        return None
    return float(np.corrcoef(xs, ys)[0, 1])


def build_fit(
    pairs: Iterable[tuple[float, float]],
    model: str,
    predict_x: float | None = None,
) -> FitResult:
    pair_list = list(pairs)
    if len(pair_list) < 2:
        raise ValueError("At least two valid points are required.")

    xs = np.array([x for x, _ in pair_list], dtype=float)
    ys = np.array([y for _, y in pair_list], dtype=float)

    if model == "linear":
        coefficients = np.polyfit(xs, ys, 1).tolist()
        predicted = np.polyval(coefficients, xs)
        formula = f"y = {coefficients[0]:.6g}x + {coefficients[1]:.6g}"
        predict_y = float(np.polyval(coefficients, predict_x)) if predict_x is not None else None
        curve_func = lambda x: float(np.polyval(coefficients, x))
    elif model == "poly2":
        coefficients = np.polyfit(xs, ys, 2).tolist()
        predicted = np.polyval(coefficients, xs)
        formula = (
            f"y = {coefficients[0]:.6g}x^2 + {coefficients[1]:.6g}x + {coefficients[2]:.6g}"
        )
        predict_y = float(np.polyval(coefficients, predict_x)) if predict_x is not None else None
        curve_func = lambda x: float(np.polyval(coefficients, x))
    elif model == "poly3":
        if len(pair_list) < 4:
            raise ValueError("Polynomial degree 3 requires at least four valid points.")
        coefficients = np.polyfit(xs, ys, 3).tolist()
        predicted = np.polyval(coefficients, xs)
        formula = (
            f"y = {coefficients[0]:.6g}x^3 + {coefficients[1]:.6g}x^2 + "
            f"{coefficients[2]:.6g}x + {coefficients[3]:.6g}"
        )
        predict_y = float(np.polyval(coefficients, predict_x)) if predict_x is not None else None
        curve_func = lambda x: float(np.polyval(coefficients, x))
    elif model == "exp":
        if np.any(ys <= 0):
            raise ValueError("Exponential fit requires all Y values to be greater than 0.")
        slope, intercept = np.polyfit(xs, np.log(ys), 1).tolist()
        a = float(np.exp(intercept))
        b = float(slope)
        predicted = a * np.exp(b * xs)
        coefficients = [a, b]
        formula = f"y = {a:.6g} * e^({b:.6g}x)"
        predict_y = float(a * exp(b * predict_x)) if predict_x is not None else None
        curve_func = lambda x: float(a * exp(b * x))
    else:
        raise ValueError(f"Unsupported model: {model}")

    residual = float(np.sum((ys - predicted) ** 2))
    total = float(np.sum((ys - np.mean(ys)) ** 2))
    r2 = 1.0 if total == 0 and residual == 0 else (1 - residual / total if total != 0 else 0.0)

    min_x, max_x = float(xs.min()), float(xs.max())
    sample_xs = [min_x] if min_x == max_x else np.linspace(min_x, max_x, 60).tolist()
    curve = [{"x": float(x), "y": curve_func(float(x))} for x in sample_xs]

    return FitResult(
        model=model,
        formula=formula,
        r2=float(r2),
        coefficients=coefficients,
        points_used=len(pair_list),
        predicted_y=predict_y,
        curve=curve,
    )


def build_auto_fit(
    pairs: Iterable[tuple[float, float]],
    predict_x: float | None = None,
) -> FitResult:
    pair_list = list(pairs)
    candidates: list[FitResult] = []
    for model in ("linear", "poly2", "poly3", "exp"):
        try:
            candidates.append(build_fit(pair_list, model, predict_x=predict_x))
        except ValueError:
            continue
    if not candidates:
        raise ValueError("No supported fit model can be applied to the current data.")
    return max(candidates, key=lambda fit: fit.r2)
