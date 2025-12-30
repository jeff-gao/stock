# IBKR 连接配置
IBKR_HOST = '127.0.0.1'
IBKR_PORT = 4002  # IB Gateway 默认端口 (TWS 请使用 7497)

# Client ID 分配策略 (Client ID Allocation Strategy)
# ------------------------------------------------
# IBKR 允许每个网关最多 32 个并发连接。
# 为了避免冲突并实现功能隔离，我们采用以下分配方案：

class ClientID:
    # [核心服务]
    # 主服务器：负责为前端 UI 提供数据、监控账户、转发手动订单
    MAIN_SERVER = 1
    
    # [自动化策略] (预留)
    # 策略引擎：负责运行 AI 剥头皮策略，独立于 UI 运行，保证稳定性
    STRATEGY_ENGINE = 2
    
    # [数据服务] (预留)
    # 数据记录器：专门负责高频数据落库或历史数据下载
    DATA_LOGGER = 3

    # [工具脚本]
    # 比如 get_todays_trades.py 等临时运行的报告工具
    # 建议使用 10-19 范围
    REPORTING_TOOL = 10
    
    # [测试与开发]
    # 单元测试、连接测试脚本
    # 建议使用 900+，避免干扰生产环境 ID
    TEST_BASE = 900

# WebSocket 配置
WEBSOCKET_PORT = 8765
