# Daily Correlation Calculator

单用户使用的日常数据记录与相关性分析工具。你可以为不同课题维护变量、录入记录，并在洞察页查看相关性与拟合结果。

## 适用场景

- 跟踪多个长期课题，例如健身、睡眠、饮食、学习、实验观察
- 为每个课题分别维护自变量和因变量
- 按记录批量录入多个值，允许部分变量留空
- 基于已有记录做相关性分析、曲线拟合和单点预测

## 功能概览

### 课题与变量管理

- 支持多个课题
- 每个课题下可创建多个自变量和因变量
- 变量类型支持 `float` 与 `bool`
- 同一课题内变量名唯一，支持改名
- 支持课题排序、变量排序
- 课题、变量、记录都支持软删除和恢复

### 记录页

- 新建记录时默认使用当前时间作为名称
- 支持手动修改记录名称
- 一次记录可录入多个变量值
- 支持空值
- `bool` 变量使用 `0` / `1`
- `float` 变量会规范化存储，并在展示时去掉无意义的尾随 `0`
- 浮点输入支持简单表达式，例如 `3+5/6`

### 洞察页

- 自变量到因变量的相关性热力图
- 线性、二次、三次、指数拟合
- 自动选择拟合模型
- 返回拟合公式、`R²`、使用点数
- 支持输入 `predict_x` 做单点预测

## 技术栈

- Python 3.13+
- FastAPI
- Uvicorn
- NumPy
- SciPy
- SQLite
- python-dotenv

## 快速开始

### 1. 初始化环境

```powershell
Copy-Item .env.example .env
uv sync
```

### 2. 启动应用

```powershell
uv run python -m app
```

默认访问地址：

```text
http://127.0.0.1:8000
```

### 3. 运行测试

```powershell
uv run python -m unittest discover -s tests -v
```

## 配置

应用默认从项目根目录下的 `.env` 读取配置。

| 变量 | 说明 | 默认值 |
| --- | --- | --- |
| `DAILY_APP_PASSWORD` | 登录密码 | `admin123` |
| `DAILY_APP_SECRET` | Session 签名密钥 | `change-me` |
| `DAILY_APP_DB` | SQLite 数据库文件路径 | `data/app.db` |
| `DAILY_APP_HOST` | 监听地址 | `127.0.0.1` |
| `DAILY_APP_PORT` | 监听端口 | `8000` |

## 数据说明

- 数据库使用 SQLite，启动时会自动初始化表结构
- 记录、变量、课题均采用软删除
- 空值不会参与相关性和拟合计算
- 相关性分析要求变量类型和角色匹配：`X` 为自变量，`Y` 为因变量
- 指数拟合要求 `Y` 值为正数，否则接口会返回错误

## 项目结构

```text
app/
  analysis.py      # 相关性、拟合、数值解析
  database.py      # SQLite schema 与连接管理
  main.py          # FastAPI 应用与 API
static/            # 前端静态页面
tests/             # 单元测试
docs/              # 设计草稿与补充文档
```

## 当前定位

这是一个偏个人使用的本地 Web 工具，重点在于：

- 低配置成本
- 高精度数值录入
- 快速观察变量关系
- 用简单部署换取足够完整的数据分析能力
