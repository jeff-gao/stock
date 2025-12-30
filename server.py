import asyncio
import json
import logging
from ib_insync import IB, Stock, util, ExecutionFilter, LimitOrder
import websockets
import config  # 引入统一配置

# 配置日志
util.logToConsole(logging.INFO)
# util.patchAsyncio() # Uncomment if needed

# --- 配置 (从 config.py 加载) ---
IBKR_HOST = config.IBKR_HOST
IBKR_PORT = config.IBKR_PORT
CLIENT_ID = config.ClientID.MAIN_SERVER
WEBSOCKET_PORT = config.WEBSOCKET_PORT

# 要订阅的股票
CONTRACT = Stock('SPY', 'SMART', 'USD')
# --- 结束配置 ---


class IBKR_Server:
    def __init__(self):
        self.ib = IB()
        self.connected_clients = set()
        self.trade_history = []
        self.net_liquidation = None
        self.total_cash_value = None

    async def handle_client(self, websocket, path):
        """处理新的 WebSocket 连接"""
        self.connected_clients.add(websocket)
        print(f"客户端已连接: {websocket.remote_address}")
        
        # Send cached history to new client
        if self.trade_history:
            try:
                await websocket.send(json.dumps({
                    "type": "trade_history",
                    "payload": self.trade_history
                }))
            except Exception as e:
                print(f"Error sending history to new client: {e}")

        # Send cached net liquidation to new client
        if self.net_liquidation:
            try:
                await websocket.send(json.dumps({
                    "type": "account_update",
                    "payload": {
                        "netLiquidation": self.net_liquidation
                    }
                }))
            except Exception as e:
                print(f"Error sending account info to new client: {e}")

        # Send cached total cash value to new client
        if self.total_cash_value:
            try:
                await websocket.send(json.dumps({
                    "type": "account_update",
                    "payload": {
                        "totalCashValue": self.total_cash_value
                    }
                }))
            except Exception as e:
                print(f"Error sending cash info to new client: {e}")

        try:
            async for message in websocket:
                try:
                    data = json.loads(message)
                    await self.process_message(data, websocket)
                except Exception as e:
                    print(f"Error processing message: {e}")
        finally:
            print(f"客户端已断开: {websocket.remote_address}")
            self.connected_clients.remove(websocket)

    async def process_message(self, data, websocket):
        msg_type = data.get('type')
        payload = data.get('payload')
        
        if msg_type == 'place_order':
            action = payload.get('action')
            quantity = payload.get('quantity')
            price = payload.get('price')
            
            print(f"Placing order: {action} {quantity} @ {price}")
            # 使用 LimitOrder 进行快速下单
            order = LimitOrder(action, quantity, price)
            
            # 提交订单
            trade = self.ib.placeOrder(CONTRACT, order)
            
            # 立即发送“下单已提交”通知
            await websocket.send(json.dumps({
                "type": "notification",
                "payload": {
                    "message": f"下单已提交: {action} {quantity} @ {price}",
                    "type": "info"
                }
            }))
            
        elif msg_type == 'modify_order':
            orderId = payload.get('orderId')
            price = payload.get('price')
            
            print(f"Modifying order {orderId} to price {price}")
            open_orders = self.ib.openOrders()
            target_order = next((o for o in open_orders if o.orderId == orderId), None)
            
            if target_order:
                target_order.lmtPrice = price
                self.ib.placeOrder(CONTRACT, target_order)
                
                await websocket.send(json.dumps({
                    "type": "notification",
                    "payload": {
                        "message": "修改成功",
                        "type": "success"
                    }
                }))
            else:
                 await websocket.send(json.dumps({
                    "type": "notification",
                    "payload": {
                        "message": "修改失败：找不到订单",
                        "type": "error"
                    }
                }))

    async def broadcast(self, message):
        """向所有连接的客户端广播消息"""
        if self.connected_clients:
            await asyncio.wait([client.send(message) for client in self.connected_clients])

    def on_pending_ticker(self, tickers):
        """当有新的报价时被调用"""
        for ticker in tickers:
            if ticker.last:
                data = {
                    "type": "last_price",
                    "payload": ticker.last
                }
                # print(f"发送数据: {data}")
                # 使用 asyncio.create_task 在事件循环中安全地广播
                asyncio.create_task(self.broadcast(json.dumps(data)))

    def on_exec_details(self, trade, fill):
        """当有新的成交时被调用"""
        print(f"New Execution: {fill}")
        
        # Broadcast notification
        msg = f"交易执行: {fill.execution.side} {fill.execution.shares} @ {fill.execution.price}"
        asyncio.create_task(self.broadcast(json.dumps({
            "type": "notification",
            "payload": {
                "message": msg,
                "type": "success"
            }
        })))
        
        # 立即更新交易历史
        asyncio.create_task(self.broadcast_trade_history())

    def on_order_status(self, trade):
        """当订单状态更新时被调用"""
        # print(f"Order Status Update: {trade.contract.symbol} - {trade.orderStatus.status}")
        if trade.orderStatus.status == 'Filled':
            # 订单完全成交时发送通知
            msg = f"订单已完成: {trade.order.action} {trade.orderStatus.filled} 股 {trade.contract.symbol}"
            asyncio.create_task(self.broadcast(json.dumps({
                "type": "notification",
                "payload": {
                    "message": msg,
                    "type": "success"
                }
            })))
        elif trade.orderStatus.status == 'Submitted':
             # 订单已提交到交易所
             pass

    async def broadcast_trade_history(self):
        """获取并广播交易历史"""
        print("Fetching trade history...")
        try:
            # 获取当天的交易记录 (美股交易时间)
            # IBKR 的 reqExecutions 默认返回当天的所有成交
            # 我们使用 clientId=0 来获取所有客户端的成交
            
            print(f"Requesting all executions for today...")
            
            # 使用 ExecutionFilter(clientId=0) 获取所有客户端的成交
            executions = await self.ib.reqExecutionsAsync(ExecutionFilter(clientId=0))
            
            print(f"Found {len(executions)} executions")
            
            trade_history = []
            # 按时间排序
            sorted_executions = sorted(executions, key=lambda x: x.execution.time)
            
            for fill in sorted_executions:
                 # 构建前端需要的 TradeRecord 格式
                 # 注意：ib_insync 的 Execution 对象通常不包含已实现盈亏(RealizedPnL)
                 # 除非是平仓单且 CommissionReport 已生成。
                 # 这里我们主要展示成交信息。
                 
                 pnl = 0
                 commission = 0
                 if fill.commissionReport:
                     pnl = fill.commissionReport.realizedPNL
                     commission = fill.commissionReport.commission
                     print(f"DEBUG: Fill {fill.execution.execId} has CommissionReport. PnL: {pnl}, Comm: {commission}")
                 else:
                     print(f"DEBUG: Fill {fill.execution.execId} has NO CommissionReport")

                 trade_record = {
                     "id": fill.execution.execId,
                     "orderId": fill.execution.orderId,
                     "permId": fill.execution.permId,
                     "symbol": fill.contract.symbol,
                     "side": fill.execution.side, # 'BOT' or 'SLD'
                     "price": fill.execution.price,
                     "quantity": fill.execution.shares,
                     "timestamp": fill.execution.time.timestamp() * 1000, # 转为毫秒时间戳
                     "time": fill.execution.time.strftime("%Y%m%d %H:%M:%S"), # 前端需要的字符串格式
                     "status": "FILLED", # 成交记录状态总是 Filled
                     "commission": commission,
                     "realizedPNL": pnl,
                     "pnl": pnl # 前端 SimpleTrader.tsx 使用 pnl 字段
                 }
                 trade_history.append(trade_record)
            
            self.trade_history = trade_history
            
            data = {
                "type": "trade_history",
                "payload": trade_history
            }
            await self.broadcast(json.dumps(data))
            
        except Exception as e:
            print(f"Error fetching trade history: {e}")
                 
                 trade_history.append({
                     "time": fill.time.isoformat(),
                     "symbol": fill.contract.symbol,
                     "side": fill.execution.side,
                     "quantity": fill.execution.shares,
                     "price": fill.execution.price,
                     "pnl": pnl
                 })
            
            # Sort by time descending
            trade_history.sort(key=lambda x: x['time'], reverse=True)
            
            self.trade_history = trade_history

            data = {
                "type": "trade_history",
                "payload": trade_history
            }
            await self.broadcast(json.dumps(data))
        except Exception as e:
            print(f"Error broadcasting trade history: {e}")
            import traceback
            traceback.print_exc()

    def on_account_summary(self, summary):
        """Handle account summary updates"""
        print(f"DEBUG: on_account_summary called: {summary}")
        # print(f"Account Summary: {summary.tag} = {summary.value}")
        if summary.currency == 'USD':
            if summary.tag == 'NetLiquidation':
                try:
                    val = float(summary.value)
                    self.net_liquidation = val
                    data = {
                        "type": "account_update",
                        "payload": {
                            "netLiquidation": val
                        }
                    }
                    asyncio.create_task(self.broadcast(json.dumps(data)))
                except ValueError:
                    pass
            elif summary.tag == 'TotalCashValue':
                try:
                    val = float(summary.value)
                    self.total_cash_value = val
                    print(f"Broadcasting Cash Value (Summary): {val}")
                    data = {
                        "type": "account_update",
                        "payload": {
                            "totalCashValue": val
                        }
                    }
                    asyncio.create_task(self.broadcast(json.dumps(data)))
                except ValueError:
                    pass

    def on_account_value(self, account_value):
        """Handle account value updates"""
        # Debug print for ALL account values to see what we are getting
        if account_value.tag in ['TotalCashValue', 'CashBalance', 'NetLiquidation']:
             print(f"DEBUG Account Value: {account_value.tag} = {account_value.value} ({account_value.currency})")
        
        # Relax currency check to include empty string or None, just in case
        is_usd = account_value.currency == 'USD' or not account_value.currency
        
        if is_usd:
            if account_value.tag == 'NetLiquidation':
                try:
                    val = float(account_value.value)
                    self.net_liquidation = val
                    data = {
                        "type": "account_update",
                        "payload": {
                            "netLiquidation": val
                        }
                    }
                    asyncio.create_task(self.broadcast(json.dumps(data)))
                except ValueError:
                    pass
            elif account_value.tag == 'TotalCashValue' or account_value.tag == 'CashBalance':
                try:
                    val = float(account_value.value)
                    self.total_cash_value = val
                    print(f"Broadcasting Cash Value ({account_value.tag}): {val}")
                    data = {
                        "type": "account_update",
                        "payload": {
                            "totalCashValue": val
                        }
                    }
                    asyncio.create_task(self.broadcast(json.dumps(data)))
                except ValueError:
                    pass
            elif account_value.tag == 'RealizedPnL':
                try:
                    val = float(account_value.value)
                    print(f"Broadcasting Realized PnL: {val}")
                    data = {
                        "type": "account_realized_pnl",
                        "payload": val
                    }
                    asyncio.create_task(self.broadcast(json.dumps(data)))
                except ValueError:
                    pass
            elif account_value.tag == 'UnrealizedPnL':
                try:
                    val = float(account_value.value)
                    print(f"Broadcasting Unrealized PnL: {val}")
                    data = {
                        "type": "account_unrealized_pnl",
                        "payload": val
                    }
                    asyncio.create_task(self.broadcast(json.dumps(data)))
                except ValueError:
                    pass

    def on_portfolio_update(self, item):
        """Handle portfolio updates"""
        portfolio = self.ib.portfolio()
        positions_payload = []
        for p in portfolio:
            positions_payload.append({
                "symbol": p.contract.symbol,
                "quantity": p.position,
                "marketPrice": p.marketPrice,
                "marketValue": p.marketValue,
                "averageCost": p.averageCost,
                "unrealizedPNL": p.unrealizedPNL,
                "realizedPNL": p.realizedPNL
            })
            
        data = {
            "type": "all_positions",
            "payload": positions_payload
        }
        asyncio.create_task(self.broadcast(json.dumps(data)))

    async def run(self):
        """主运行函数"""
        while True:
            try:
                print(f"正在尝试连接到 IBKR Gateway/TWS on {IBKR_HOST}:{IBKR_PORT} (ClientId={CLIENT_ID})...")
                await self.ib.connectAsync(IBKR_HOST, IBKR_PORT, clientId=CLIENT_ID, timeout=15, readonly=True)
                print("连接成功！")
                break
            except Exception as e:
                print(f"连接失败: {e}")
                print("可能之前的连接尚未断开或被占用，5秒后重试...")
                await asyncio.sleep(5)
        
        # 设置市场数据类型为 3 (延迟数据) 来解决 Error 10197
        # 1=实时, 2=冻结, 3=延迟, 4=延迟冻结
        self.ib.reqMarketDataType(3)
        
        self.ib.reqMktData(CONTRACT, '', False, False)
        self.ib.pendingTickersEvent += self.on_pending_ticker
        self.ib.execDetailsEvent += self.on_exec_details
        self.ib.orderStatusEvent += self.on_order_status
        
        # Subscribe to account updates
        self.ib.accountValueEvent += self.on_account_value
        self.ib.updatePortfolioEvent += self.on_portfolio_update
        
        # 请求所有客户端的未结订单 (不仅仅是当前 Client ID 的)
        print("Requesting all open orders...", flush=True)
        self.ib.reqAllOpenOrders()
        
        print("Requesting account updates...", flush=True)
        # Try to get managed accounts first
        accounts = self.ib.managedAccounts()
        print(f"Managed accounts: {accounts}", flush=True)
        account = accounts[0] if accounts else ''
        
        # Correctly await the async method with correct arguments
        # await self.ib.reqAccountUpdatesAsync(account)
        # Use low-level client to avoid blocking
        self.ib.reqAccountUpdatesAsync(account)
        
        # Request account summary using low-level client
        reqId = self.ib.client.getReqId()
        print(f"Requesting account summary (low-level) with reqId {reqId}...", flush=True)
        self.ib.client.reqAccountSummary(reqId, "All", "TotalCashValue,NetLiquidation")
        
        # Also try high-level async (no args)
        self.ib.reqAccountSummaryAsync()
        
        print(f"Account updates requested for {account}.", flush=True)
        
        # Send initial account values if available
        print("Checking initial account values...", flush=True)
        for av in self.ib.accountValues():
            self.on_account_value(av)
            
        # Send initial portfolio if available
        for item in self.ib.portfolio():
            self.on_portfolio_update(item)

        server = await websockets.serve(self.handle_client, "localhost", WEBSOCKET_PORT)
        print(f"WebSocket 服务器已在 ws://localhost:{WEBSOCKET_PORT} 上启动")
        
        # Initial fetch of trade history
        asyncio.create_task(self.broadcast_trade_history())
        
        # Debug task
        asyncio.create_task(self.debug_account_values())
        
        await server.wait_closed()

    async def debug_account_values(self):
        while True:
            await asyncio.sleep(5)
            print(f"DEBUG: Account Values Count: {len(self.ib.accountValues())}")
            for av in self.ib.accountValues():
                if av.tag in ['TotalCashValue', 'CashBalance', 'NetLiquidation']:
                    print(f"DEBUG: Found {av.tag}: {av.value}")
                    self.on_account_value(av)
        while True:
            await asyncio.sleep(5)
            # print(f"DEBUG: Account Values Count: {len(self.ib.accountValues())}")
            for av in self.ib.accountValues():
                if av.tag in ['TotalCashValue', 'CashBalance', 'NetLiquidation']:
                    print(f"DEBUG: Found {av.tag}: {av.value}")
                    # Force update if found
                    self.on_account_value(av)
            
            # Check account summary
            for summary in self.ib.accountSummary():
                if summary.tag in ['TotalCashValue', 'NetLiquidation']:
                    print(f"DEBUG: Found Summary {summary.tag}: {summary.value}")
                    self.on_account_summary(summary)

if __name__ == "__main__":
    server = IBKR_Server()
    try:
        asyncio.run(server.run())
    except (KeyboardInterrupt, SystemExit):
        print("服务已停止。")
    except Exception as e:
        print(f"发生意外错误: {e}")
    finally:
        try:
            if server.ib.isConnected():
                server.ib.disconnect()
                print("IB连接已断开")
        except Exception:
            pass