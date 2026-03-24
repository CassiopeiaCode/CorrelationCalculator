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


if __name__ == "__main__":
    unittest.main()
