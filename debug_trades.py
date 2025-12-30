import asyncio
from ib_insync import IB, ExecutionFilter, util
import config
from datetime import datetime, timedelta
import pytz

# 配置日志
util.logToConsole()

async def main():
    ib = IB()
    try:
        # 尝试使用 Client ID 1 (主服务器 ID)
        client_id = 1
        print(f"正在连接到 IBKR (Host={config.IBKR_HOST}, Port={config.IBKR_PORT}, ClientId={client_id})...")
        
        await ib.connectAsync(config.IBKR_HOST, config.IBKR_PORT, clientId=client_id)
        print("连接成功！")
        await asyncio.sleep(1)
        
        # 1. 获取服务器当前时间 (使用异步方法)
        server_time = await ib.reqCurrentTimeAsync()
        print(f"服务器当前时间 (UTC): {server_time}")
        
        print("\n--- 尝试方法 1: 获取当前会话所有成交 (clientId=0) ---")
        exec_filter = ExecutionFilter(clientId=0)
        executions = await ib.reqExecutionsAsync(exec_filter)
        print(f"方法 1 找到 {len(executions)} 条成交记录")
        for fill in executions:
            print(f" [1] {fill.execution.time} | {fill.contract.symbol} | {fill.execution.side} | PnL: {fill.commissionReport.realizedPNL if fill.commissionReport else 'N/A'}")

        print("\n--- 尝试方法 4: 指定 Account Code ---")
        exec_filter_acct = ExecutionFilter(clientId=0, acctCode='U16550568')
        executions_acct = await ib.reqExecutionsAsync(exec_filter_acct)
        print(f"方法 4 找到 {len(executions_acct)} 条成交记录")
        for fill in executions_acct:
            print(f" [4] {fill.execution.time} | {fill.contract.symbol} | {fill.execution.side} | PnL: {fill.commissionReport.realizedPNL if fill.commissionReport else 'N/A'}")

    except Exception as e:
        print(f"发生错误: {e}")
        import traceback
        traceback.print_exc()
    finally:
        if ib.isConnected():
            ib.disconnect()
            print("\n连接已断开")

if __name__ == '__main__':
    try:
        asyncio.run(main())
    except RuntimeError:
        loop = asyncio.get_event_loop()
        loop.run_until_complete(main())
