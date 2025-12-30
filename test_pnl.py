import asyncio
from ib_insync import IB, ExecutionFilter, util
import config

# 配置日志
util.logToConsole()

async def main():
    ib = IB()
    try:
        # 使用配置中的报告工具 ID
        client_id = config.ClientID.REPORTING_TOOL
        print(f"正在连接到 IBKR (Host={config.IBKR_HOST}, Port={config.IBKR_PORT}, ClientId={client_id})...")
        
        await ib.connectAsync(config.IBKR_HOST, config.IBKR_PORT, clientId=client_id)
        print("连接成功！")
        
        # 1. 获取账户资金及盈亏 (Account Values)
        print("\n--- 1. 获取账户资金及盈亏 (Account Values) ---")
        # 确保已订阅账户更新
        accounts = ib.managedAccounts()
        if accounts:
            account = accounts[0]
            print(f"正在订阅账户 {account} 的更新...")
            # ib_insync 的 reqAccountUpdates 只需要 account 参数 (默认 subscribe=True)
            ib.reqAccountUpdates(account)
            await asyncio.sleep(2)
            
            print(f"收到 {len(ib.accountValues())} 条资金记录:")
            for item in ib.accountValues():
                if item.tag in ['NetLiquidation', 'TotalCashValue', 'RealizedPnL', 'UnrealizedPnL']:
                    print(f"  Tag: {item.tag}, Value: {item.value}, Currency: {item.currency}")
        else:
            print("未找到管理账户")

        # 2. 获取今日成交及单笔盈亏
        print("\n--- 2. 获取今日成交及单笔盈亏 (Executions) ---")
        # clientId=0 获取所有客户端的成交
        exec_filter = ExecutionFilter(clientId=0)
        fills = await ib.reqExecutionsAsync(exec_filter)
        
        print(f"收到 {len(fills)} 条成交记录:")
        total_calculated_pnl = 0.0
        
        for fill in fills:
            pnl = 0.0
            if fill.commissionReport:
                pnl = fill.commissionReport.realizedPNL
                commission = fill.commissionReport.commission
                print(f"  [有佣金报告] Time: {fill.execution.time} | Symbol: {fill.contract.symbol} | Side: {fill.execution.side} | Qty: {fill.execution.shares} | Price: {fill.execution.price} | PnL: {pnl} | Comm: {commission}")
            else:
                print(f"  [无佣金报告] Time: {fill.execution.time} | Symbol: {fill.contract.symbol} | Side: {fill.execution.side} | Qty: {fill.execution.shares} | Price: {fill.execution.price}")
            
            total_calculated_pnl += pnl

        print(f"\n计算出的今日总已实现盈亏 (Sum of per-trade PnL): {total_calculated_pnl}")

        # 3. 尝试获取 PnL (reqPnL) - 需要订阅
        # 注意: reqPnL 是订阅流，这里我们只简单订阅一下看是否有初始回调
        print("\n--- 3. 尝试订阅 PnL (reqPnL) ---")
        accounts = ib.managedAccounts()
        if accounts:
            account = accounts[0]
            print(f"正在订阅账户 {account} 的 PnL...")
            
            def on_pnl(entry):
                print(f"  >>> PnL Update: DailyPnL={entry.dailyPnL}, UnrealizedPnL={entry.unrealizedPnL}, RealizedPnL={entry.realizedPnL}")

            ib.reqPnL(account)
            ib.pnlEvent += on_pnl
            
            # 等待几秒钟接收数据
            await asyncio.sleep(3)
            ib.cancelPnL(account)
        else:
            print("未找到管理账户，跳过 reqPnL 测试")

    except Exception as e:
        print(f"发生错误: {e}")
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
