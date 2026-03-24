import os
import tempfile
import unittest

from fastapi.testclient import TestClient


class AppTests(unittest.TestCase):
    def setUp(self):
        self.tempdir = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        os.environ["DAILY_APP_DB"] = os.path.join(self.tempdir.name, "test.db")
        os.environ["DAILY_APP_PASSWORD"] = "secret"
        os.environ["DAILY_APP_SECRET"] = "test-secret"

        from app.main import app

        self.client = TestClient(app)
        self.client.__enter__()

    def tearDown(self):
        self.client.__exit__(None, None, None)

    def login(self):
        response = self.client.post("/api/login", json={"password": "secret"})
        self.assertEqual(response.status_code, 200)

    def test_requires_login(self):
        response = self.client.get("/api/projects")
        self.assertEqual(response.status_code, 401)

    def test_project_record_and_insight_flow(self):
        self.login()
        project = self.client.post("/api/projects", json={"name": "fitness", "description": "daily"}).json()
        project_id = project["id"]

        x_var = self.client.post(
            f"/api/projects/{project_id}/variables",
            json={"name": "exercise", "kind": "independent", "value_type": "float"},
        ).json()
        y_var = self.client.post(
            f"/api/projects/{project_id}/variables",
            json={"name": "weight", "kind": "dependent", "value_type": "float"},
        ).json()
        bool_var = self.client.post(
            f"/api/projects/{project_id}/variables",
            json={"name": "supplement", "kind": "independent", "value_type": "bool"},
        ).json()

        record = self.client.post(f"/api/projects/{project_id}/records", json={}).json()
        record_id = record["id"]
        save_response = self.client.put(
            f"/api/projects/{project_id}/records/{record_id}/values",
            json={
                "values": [
                    {"variable_id": x_var["id"], "value_text": "1.5000", "is_null": False},
                    {"variable_id": y_var["id"], "value_text": "70.2500", "is_null": False},
                    {"variable_id": bool_var["id"], "value_text": "1", "is_null": False},
                ]
            },
        )
        self.assertEqual(save_response.status_code, 200)

        record_two = self.client.post(f"/api/projects/{project_id}/records", json={}).json()
        self.client.put(
            f"/api/projects/{project_id}/records/{record_two['id']}/values",
            json={
                "values": [
                    {"variable_id": x_var["id"], "value_text": "2.0", "is_null": False},
                    {"variable_id": y_var["id"], "value_text": "69.8", "is_null": False},
                    {"variable_id": bool_var["id"], "value_text": "0", "is_null": False},
                ]
            },
        )

        detail = self.client.get(f"/api/projects/{project_id}/records/{record_id}").json()
        exercise_value = next(item for item in detail["values"] if item["variable_id"] == x_var["id"])
        self.assertEqual(exercise_value["display_value"], "1.5")

        correlation = self.client.get(f"/api/projects/{project_id}/insights/correlation")
        self.assertEqual(correlation.status_code, 200)
        self.assertEqual(len(correlation.json()["matrix"]), 2)

        fit = self.client.get(
            f"/api/projects/{project_id}/insights/fit",
            params={
                "x_variable_id": x_var["id"],
                "y_variable_id": y_var["id"],
                "model": "linear",
                "predict_x": "2.5",
            },
        )
        self.assertEqual(fit.status_code, 200)
        fit_json = fit.json()
        self.assertEqual(fit_json["points_used"], 2)
        self.assertIsNotNone(fit_json["predicted_y"])

    def test_float_expression_is_evaluated_on_save(self):
        self.login()
        project = self.client.post("/api/projects", json={"name": "expr", "description": "calc"}).json()
        project_id = project["id"]
        variable = self.client.post(
            f"/api/projects/{project_id}/variables",
            json={"name": "score", "kind": "independent", "value_type": "float"},
        ).json()
        record = self.client.post(f"/api/projects/{project_id}/records", json={}).json()

        response = self.client.put(
            f"/api/projects/{project_id}/records/{record['id']}/values",
            json={
                "values": [
                    {"variable_id": variable["id"], "value_text": "3+5/6", "is_null": False},
                ]
            },
        )
        self.assertEqual(response.status_code, 200)
        value = response.json()["values"][0]
        self.assertEqual(value["value_text"], "3.833333333333333333333333333")
        self.assertEqual(value["display_value"], "3.833333333333333333333333333")

    def test_null_and_false_or_zero_are_distinct(self):
        self.login()
        project = self.client.post("/api/projects", json={"name": "null-check", "description": ""}).json()
        project_id = project["id"]
        bool_var = self.client.post(
            f"/api/projects/{project_id}/variables",
            json={"name": "flag", "kind": "independent", "value_type": "bool"},
        ).json()
        float_var = self.client.post(
            f"/api/projects/{project_id}/variables",
            json={"name": "amount", "kind": "dependent", "value_type": "float"},
        ).json()
        record = self.client.post(f"/api/projects/{project_id}/records", json={}).json()

        response = self.client.put(
            f"/api/projects/{project_id}/records/{record['id']}/values",
            json={
                "values": [
                    {"variable_id": bool_var["id"], "value_text": None, "is_null": True},
                    {"variable_id": float_var["id"], "value_text": "0", "is_null": False},
                ]
            },
        )
        self.assertEqual(response.status_code, 200)
        values = {item["variable_id"]: item for item in response.json()["values"]}
        self.assertTrue(values[bool_var["id"]]["is_null"])
        self.assertIsNone(values[bool_var["id"]]["value_text"])
        self.assertFalse(values[float_var["id"]]["is_null"])
        self.assertEqual(values[float_var["id"]]["value_text"], "0")
        self.assertEqual(values[float_var["id"]]["display_value"], "0")

    def test_exponential_fit_rejects_non_positive_y(self):
        self.login()
        project = self.client.post("/api/projects", json={"name": "exp", "description": ""}).json()
        project_id = project["id"]
        x_var = self.client.post(
            f"/api/projects/{project_id}/variables",
            json={"name": "x", "kind": "independent", "value_type": "float"},
        ).json()
        y_var = self.client.post(
            f"/api/projects/{project_id}/variables",
            json={"name": "y", "kind": "dependent", "value_type": "float"},
        ).json()
        for x_value, y_value in [("1", "0"), ("2", "3")]:
            record = self.client.post(f"/api/projects/{project_id}/records", json={}).json()
            self.client.put(
                f"/api/projects/{project_id}/records/{record['id']}/values",
                json={
                    "values": [
                        {"variable_id": x_var["id"], "value_text": x_value, "is_null": False},
                        {"variable_id": y_var["id"], "value_text": y_value, "is_null": False},
                    ]
                },
            )
        fit = self.client.get(
            f"/api/projects/{project_id}/insights/fit",
            params={"x_variable_id": x_var["id"], "y_variable_id": y_var["id"], "model": "exp"},
        )
        self.assertEqual(fit.status_code, 400)

    def test_variable_reorder_updates_project_record_and_insight_order(self):
        self.login()
        project = self.client.post("/api/projects", json={"name": "reorder", "description": ""}).json()
        project_id = project["id"]
        v1 = self.client.post(
            f"/api/projects/{project_id}/variables",
            json={"name": "x1", "kind": "independent", "value_type": "float"},
        ).json()
        v2 = self.client.post(
            f"/api/projects/{project_id}/variables",
            json={"name": "y1", "kind": "dependent", "value_type": "float"},
        ).json()
        v3 = self.client.post(
            f"/api/projects/{project_id}/variables",
            json={"name": "x2", "kind": "independent", "value_type": "float"},
        ).json()
        record = self.client.post(f"/api/projects/{project_id}/records", json={}).json()
        self.client.put(
            f"/api/projects/{project_id}/records/{record['id']}/values",
            json={
                "values": [
                    {"variable_id": v1["id"], "value_text": "1", "is_null": False},
                    {"variable_id": v2["id"], "value_text": "2", "is_null": False},
                    {"variable_id": v3["id"], "value_text": "3", "is_null": False},
                ]
            },
        )
        response = self.client.put(
            f"/api/projects/{project_id}/variables/reorder",
            json={"variable_ids": [v3["id"], v2["id"], v1["id"]]},
        )
        self.assertEqual(response.status_code, 200)

        project_detail = self.client.get(f"/api/projects/{project_id}").json()
        self.assertEqual([item["id"] for item in project_detail["variables"]], [v3["id"], v2["id"], v1["id"]])

        record_detail = self.client.get(f"/api/projects/{project_id}/records/{record['id']}").json()
        self.assertEqual([item["variable_id"] for item in record_detail["values"]], [v3["id"], v2["id"], v1["id"]])

        correlation = self.client.get(f"/api/projects/{project_id}/insights/correlation").json()
        self.assertEqual([item["id"] for item in correlation["independents"]], [v3["id"], v1["id"]])
        self.assertEqual([item["id"] for item in correlation["dependents"]], [v2["id"]])

    def test_project_reorder_and_restore_from_trash(self):
        self.login()
        p1 = self.client.post("/api/projects", json={"name": "p1", "description": ""}).json()
        p2 = self.client.post("/api/projects", json={"name": "p2", "description": ""}).json()
        p3 = self.client.post("/api/projects", json={"name": "p3", "description": ""}).json()

        reorder = self.client.put("/api/projects/reorder", json={"project_ids": [p3["id"], p1["id"], p2["id"]]})
        self.assertEqual(reorder.status_code, 200)
        active_projects = self.client.get("/api/projects").json()
        self.assertEqual([item["id"] for item in active_projects], [p3["id"], p1["id"], p2["id"]])

        delete_response = self.client.delete(f"/api/projects/{p1['id']}")
        self.assertEqual(delete_response.status_code, 200)
        active_projects = self.client.get("/api/projects").json()
        self.assertEqual([item["id"] for item in active_projects], [p3["id"], p2["id"]])
        trash_projects = self.client.get("/api/trash/projects").json()
        self.assertEqual([item["id"] for item in trash_projects], [p1["id"]])

        restore_response = self.client.post(f"/api/trash/projects/{p1['id']}/restore")
        self.assertEqual(restore_response.status_code, 200)
        active_projects = self.client.get("/api/projects").json()
        self.assertEqual([item["id"] for item in active_projects], [p3["id"], p2["id"], p1["id"]])

    def test_variable_and_record_soft_delete_and_restore(self):
        self.login()
        project = self.client.post("/api/projects", json={"name": "trash-items", "description": ""}).json()
        project_id = project["id"]
        variable = self.client.post(
            f"/api/projects/{project_id}/variables",
            json={"name": "temp", "kind": "independent", "value_type": "float"},
        ).json()
        kept_variable = self.client.post(
            f"/api/projects/{project_id}/variables",
            json={"name": "kept", "kind": "dependent", "value_type": "float"},
        ).json()
        record = self.client.post(f"/api/projects/{project_id}/records", json={"display_name": "r1"}).json()
        kept_record = self.client.post(f"/api/projects/{project_id}/records", json={"display_name": "r2"}).json()

        delete_variable = self.client.delete(f"/api/projects/{project_id}/variables/{variable['id']}")
        delete_record = self.client.delete(f"/api/projects/{project_id}/records/{record['id']}")
        self.assertEqual(delete_variable.status_code, 200)
        self.assertEqual(delete_record.status_code, 200)

        detail = self.client.get(f"/api/projects/{project_id}").json()
        self.assertEqual([item["id"] for item in detail["variables"]], [kept_variable["id"]])
        self.assertEqual([item["id"] for item in detail["records"]], [kept_record["id"]])

        trash = self.client.get(f"/api/projects/{project_id}/trash").json()
        self.assertEqual([item["id"] for item in trash["variables"]], [variable["id"]])
        self.assertEqual([item["id"] for item in trash["records"]], [record["id"]])

        restore_variable = self.client.post(f"/api/projects/{project_id}/trash/variables/{variable['id']}/restore")
        restore_record = self.client.post(f"/api/projects/{project_id}/trash/records/{record['id']}/restore")
        self.assertEqual(restore_variable.status_code, 200)
        self.assertEqual(restore_record.status_code, 200)

        detail = self.client.get(f"/api/projects/{project_id}").json()
        self.assertEqual([item["id"] for item in detail["variables"]], [kept_variable["id"], variable["id"]])
        self.assertEqual([item["id"] for item in detail["records"]], [kept_record["id"], record["id"]])


if __name__ == "__main__":
    unittest.main()
