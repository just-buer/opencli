webmcp run getOrderList \
  --startTime "2026-04-08 00:00:00" \
  --endTime "2026-04-09 00:00:00" \
  --pageSize 50 \
  --orderType 1



  <!DOCTYPE html>
<html>
<head><meta charset="utf-8"><title>Order Tools</title></head>
<body>
<h1>Order API Tools</h1>
<script>
window.__opencli_tools = [
  {
    name: 'getOrderList',
    description: 'Query order list from the API with various filter parameters',
    inputSchema: {
      type: 'object',
      properties: {
        pageIndex:             { type: 'number',  description: 'Page number (default: 1)' },
        pageSize:              { type: 'number',  description: 'Page size (default: 20)' },
        startTime:             { type: 'string',  description: 'Start time, e.g. 2026-04-08 00:00:00' },
        endTime:               { type: 'string',  description: 'End time, e.g. 2026-04-09 00:00:00' },
        isProxy:               { type: 'boolean', description: 'Is proxy order (default: false)' },
        orderType:             { type: 'number',  description: 'Order type (default: 1)' },
        supplementStatus:      { type: 'boolean', description: 'Supplement status (default: true)' },
        currentReceivedMoney:  { type: 'string',  description: 'Current received money filter' },
        amount:                { type: 'string',  description: 'Amount filter' },
        supplementType:        { type: 'number',  description: 'Supplement type (default: 0)' },
        notInOrderStatusIds:   { type: 'string',  description: 'Comma-separated status IDs to exclude, e.g. 10,20' },
      },
      required: ['startTime', 'endTime'],
    },
    execute: async (args) => {
      const base = 'https://xxxxxxx/v1.0/order/getList';
      const params = new URLSearchParams();

      params.set('pageIndex',            String(args.pageIndex ?? 1));
      params.set('pageSize',             String(args.pageSize ?? 20));
      params.set('startTime',            args.startTime);
      params.set('endTime',              args.endTime);
      params.set('isProxy',              String(args.isProxy ?? false));
      params.set('orderType',            String(args.orderType ?? 1));
      params.set('supplementStatus',     String(args.supplementStatus ?? true));
      params.set('currentReceivedMoney', args.currentReceivedMoney ?? '');
      params.set('amount',               args.amount ?? '');
      params.set('supplementType',       String(args.supplementType ?? 0));

      // 数组参数需要特殊处理：notInOrderStatusIds[]=10&notInOrderStatusIds[]=20
      const ids = args.notInOrderStatusIds
        ? String(args.notInOrderStatusIds).split(',').map(s => s.trim())
        : ['10'];
      ids.forEach(id => params.append('notInOrderStatusIds[]', id));

      const res = await fetch(`${base}?${params.toString()}`, {
        credentials: 'include',  // 携带 cookie（登录态）
      });
      return await res.json();
    }
  }
];
</script>
</body>
</html>

# 列出工具
npm run dev -- webmcp list --url http://localhost:5500/webmcp-testbed.html

# 运行 echo
npm run dev -- webmcp run echo --url http://localhost:5500/webmcp-testbed.html --message "hello webmcp"

# 运行 counter（测试有副作用的工具）
npm run dev -- webmcp run counter --url http://localhost:5500/webmcp-testbed.html --delta 10

# 运行 slowTask（测试异步）
npm run dev -- webmcp run slowTask --url http://localhost:5500/webmcp-testbed.html --ms 2000 --label test

# 运行 getDOM（测试 DOM 查询）
npm run dev -- webmcp run getDOM --url http://localhost:5500/webmcp-testbed.html

# 运行 errorTest（测试错误处理）
npm run dev -- webmcp run errorTest --url http://localhost:5500/webmcp-testbed.html


# 터미널 1 — 서버
npx serve docs -p 5500

# 터미널 2 — CLI 테스트
npm run dev -- webmcp list --url http://localhost:5500/webmcp-testbed.html

npm run dev -- webmcp run echo \
  --url http://localhost:5500/webmcp-testbed.html \
  --message "hello"