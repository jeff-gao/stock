from ib_insync import *
import asyncio

async def main():
    ib = IB()
    await ib.connectAsync('127.0.0.1', 4002, clientId=13)
    
    print("Requesting account updates...")
    await ib.reqAccountUpdatesAsync('')
    
    print("Waiting for data...")
    await asyncio.sleep(5)
    
    print(f"Account Values: {len(ib.accountValues())}")
    for av in ib.accountValues():
        if av.tag in ['TotalCashValue', 'CashBalance', 'NetLiquidation']:
            print(f"{av.tag}: {av.value}")
            
    ib.disconnect()

if __name__ == '__main__':
    asyncio.run(main())
