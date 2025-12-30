from ib_insync import *
import datetime
import logging

import json
import os
import config  # 引入统一配置

# 配置日志，避免过多输出
util.logToConsole(logging.WARNING)

def main():
    ib = IB()
    try:
        # 连接到 IB Gateway 或 TWS
        # 使用配置中的报告工具 ID
        client_id = config.ClientID.REPORTING_TOOL
        print(f"正在连接到 IBKR (ClientId={client_id})...")
        ib.connect(config.IBKR_HOST, config.IBKR_PORT, clientId=client_id)
    except Exception as e:
        print(f"连接失败: {e}")
        return

    print(f"连接成功。当前 TWS 时间: {ib.reqCurrentTime()}")
    
    # 1. 检查 TWS 时间
    tws_time = ib.reqCurrentTime()
    if tws_time.tzinfo is None:
        tws_time = tws_time.replace(tzinfo=datetime.timezone.utc)
    
    # 转换为美股时间 (EST)
    us_eastern = datetime.timezone(datetime.timedelta(hours=-5))
    tws_time_us = tws_time.astimezone(us_eastern)
    print(f"\n[重要] TWS 当前时间 (美股EST): {tws_time_us.strftime('%Y-%m-%d %H:%M:%S')}")
    print(f"       如果此时间早于您的交易时间，您将无法看到交易记录！\n")

    # 请求执行报告
    print("正在获取执行记录...")
    
    # 尝试获取所有客户端的所有记录 (无时间限制)
    print("尝试过滤器: clientId=0 (获取所有客户端记录)...")
    fills = ib.reqExecutions(ExecutionFilter(clientId=0))
    print(f"共获取到 {len(fills)} 条执行记录。")

    if len(fills) > 0:
        print("\n发现记录详情:")
        for f in fills[:5]: # 只打印前5条
            print(f" - 时间: {f.execution.time} | 客户端ID: {f.execution.clientId} | 订单ID: {f.execution.orderId} | 代码: {f.contract.symbol}")
    else:
        print("未找到任何记录。可能原因: 1. TWS时间未到 2. 权限不足")

    # 导出为 JSON
    trades_data = []

    # 导出为 JSON
    trades_data = []
    
    # 定义美股时区 (EST = UTC-5)
    us_eastern = datetime.timezone(datetime.timedelta(hours=-5))
    
    # 使用之前获取的 tws_time (避免重复调用导致连接问题)
    # tws_time = ib.reqCurrentTime() 
    # 注意: 上面已经调用过一次 reqCurrentTime，这里直接使用 datetime.datetime.now(datetime.timezone.utc) 
    # 或者如果 ib 对象保存了时间... 实际上 ib.reqCurrentTime() 返回的是服务器时间。
    # 为了简单，我们假设服务器时间就是刚才打印的时间，或者再次获取前检查连接。
    
    # 这里我们直接用 UTC 时间转换，因为我们主要关心的是日期比较
    # 如果需要精确的 TWS 时间，应该在上面保存下来
    
    # 重新获取一次，但加个 try-catch
    try:
        tws_time = ib.reqCurrentTime()
    except:
        tws_time = datetime.datetime.now(datetime.timezone.utc)

    if tws_time.tzinfo is None:
        tws_time = tws_time.replace(tzinfo=datetime.timezone.utc)
    tws_time_us = tws_time.astimezone(us_eastern)
    today_us = tws_time_us.date()
    
    print(f"当前美股日期(TWS): {today_us} 时间: {tws_time_us.strftime('%H:%M:%S')}")

    for fill in fills:
        contract = fill.contract
        execution = fill.execution
        commission = fill.commissionReport
        
        # execution.time 通常是 UTC 时间 (timezone-aware)
        # 将其转换为美股时间
        exec_time = execution.time
        if exec_time.tzinfo is None:
            # 如果是 naive，假设是 UTC (ib_insync 通常这样做)
            exec_time = exec_time.replace(tzinfo=datetime.timezone.utc)
        
        exec_time_us = exec_time.astimezone(us_eastern)
        exec_date_us = exec_time_us.date()
        
        print(f"发现记录: ID={execution.execId}, Time(US)={exec_time_us}")

        # 筛选美股当天的交易
        if exec_date_us == today_us:
            # Format time as YYYY-MM-DD HH:mm:ss
            time_str = exec_time_us.strftime('%Y-%m-%d %H:%M:%S')
            
            trade = {
                "id": execution.execId,
                "orderId": execution.orderId,
                "permId": execution.permId,
                "time": time_str,
                "symbol": contract.symbol,
                "side": execution.side,
                "quantity": execution.shares,
                "price": execution.price,
                "pnl": execution.realizedPNL if execution.realizedPNL else 0,
                "commission": commission.commission if commission else 0
            }
            trades_data.append(trade)

    # Sort by time descending
    trades_data.sort(key=lambda x: x['time'], reverse=True)

    with open('trades.json', 'w') as f:
        json.dump(trades_data, f, indent=2)
    
    print(f"已将 {len(trades_data)} 条美股今日({today_us})的交易记录保存到 trades.json")
    
    # 打印到控制台
    if len(trades_data) > 0:
        print("\n" + "="*80)
        print(f"{'时间 (EST)':<25} {'代码':<10} {'方向':<5} {'数量':<10} {'价格':<10} {'盈亏':<10}")
        print("-" * 80)
        for t in trades_data:
             print(f"{t['time']:<25} {t['symbol']:<10} {t['side']:<5} {t['quantity']:<10} {t['price']:<10.2f} {t['pnl']:<10}")
        print("-" * 80)
    else:
        print("未找到美股今日的交易记录。")

    ib.disconnect()

if __name__ == '__main__':
    main()
