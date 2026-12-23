from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.api.v1.routes import router as api_v1_router
from app.api.personnel import router as personnel_router
from app.api.department import router as department_router
from app.api.yearSelect import router as yearSelect_router
from app.api.holiday import router as holiday_router
from app.core.settings import settings
from app.api.login import router as login_router
from app.api.user import router as user_router
from app.api.jinanWorkRate import router as jinan_work_rate_router

app = FastAPI(title="React-FastAPI-MySQL 后端")

# 跨域配置（允许React前端访问）
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000"],  # Vite默认前端地址
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# 注册路由
app.include_router(api_v1_router)
app.include_router(personnel_router)

app.include_router(login_router)
app.include_router(user_router)
app.include_router(department_router)
app.include_router(holiday_router)
app.include_router(yearSelect_router)
app.include_router(jinan_work_rate_router)

@app.get("/api/health")
def health():
    return {"status": "ok", "env": settings.APP_ENV}


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(
        "app.main:app",
        host=settings.SERVER_HOST,
        port=settings.SERVER_PORT,
        reload=True,
    )
