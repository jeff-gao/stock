from ib_insync import *
import logging

util.logToConsole(logging.WARNING)

def main():
    ib = IB()
    try:
        ib.connect('127.0.0.1', 4002, clientId=16)
    except Exception as e:
        print(f"Connection failed: {e}")
        return

    print("Connected.")

    print("\nTesting default filter...")
    fills = ib.reqExecutions(ExecutionFilter())
    print(f"Default filter count: {len(fills)}")

    print("\nTesting clientId=0 filter...")
    fills = ib.reqExecutions(ExecutionFilter(clientId=0))
    print(f"clientId=0 filter count: {len(fills)}")

    print("\nTesting acctCode='U16550568' filter...")
    fills = ib.reqExecutions(ExecutionFilter(acctCode='U16550568'))
    print(f"acctCode filter count: {len(fills)}")
    
    print("\nTesting time='20251220-00:00:00' filter...")
    fills = ib.reqExecutions(ExecutionFilter(clientId=0, time="20251220-00:00:00"))
    print(f"Time filter count: {len(fills)}")

    ib.disconnect()

if __name__ == '__main__':
    main()
