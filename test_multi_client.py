import asyncio
from ib_insync import IB, util

async def main():
    ib_data = IB()
    ib_trade = IB()
    
    try:
        print("正在连接数据客户端 (clientId=101)...")
        await ib_data.connectAsync('127.0.0.1', 4002, clientId=101)
        
        print("正在连接交易客户端 (clientId=102)...")
        await ib_trade.connectAsync('127.0.0.1', 4002, clientId=102)
        
        print(f"数据客户端连接状态: {ib_data.isConnected()}")
        print(f"交易客户端连接状态: {ib_trade.isConnected()}")
        
        # 异步获取时间
        t1 = await ib_data.reqCurrentTimeAsync()
        t2 = await ib_trade.reqCurrentTimeAsync()
        
        print(f"数据客户端时间: {t1}")
        print(f"交易客户端时间: {t2}")
        
    finally:
        ib_data.disconnect()
        ib_trade.disconnect()

if __name__ == '__main__':
    try:
        asyncio.run(main())
    except Exception as e:
        print(f"Error: {e}")
