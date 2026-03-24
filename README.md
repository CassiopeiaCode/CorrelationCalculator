# Daily Correlation Calculator

单用户使用的 daily 计算网站，支持：

- 多课题管理
- 每个课题下的自变量 / 因变量管理
- 动态记录录入，支持空值和 BOOL
- 相关性热力图
- 线性 / 二次 / 三次 / 指数拟合
- R² 与单点预测

## 使用 uv

```powershell
Copy-Item .env.example .env
uv sync
```

## 运行

```powershell
uv run python -m app
```

默认访问 `http://127.0.0.1:8000`。

`HOST` 和 `PORT` 由 `.env` 控制。

## 测试

```powershell
uv run python -m unittest discover -s tests -v
```

默认读取项目根目录下的 `.env`。

关键配置：

- `DAILY_APP_PASSWORD`：登录密码，默认 `admin123`
- `DAILY_APP_SECRET`：Session 签名密钥，默认 `dev-secret`
- `DAILY_APP_DB`：SQLite 文件路径，默认 `data/app.db`
- `DAILY_APP_HOST`：监听地址，默认 `127.0.0.1`
- `DAILY_APP_PORT`：监听端口，默认 `8000`
