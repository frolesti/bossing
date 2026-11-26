import type { ComparisonItem } from './shopping-plan';

export interface OptimizationRoute {
  totalCost: number | null;
  subtotal: number;
  comparable: boolean;
  status: string;
  totalDistance: number;
  stops: {
    supermarket: { id: string; name: string; address: string };
    items: (Omit<ComparisonItem, 'itemId' | 'productName'> & { name: string })[];
  }[];
}

interface ComparisonMessage {
  type: 'routes' | 'complete' | 'error';
  routes?: OptimizationRoute[];
  error?: string;
  meta?: { historyStatus?: string };
}

export async function readComparisonResponse(
  response: Response,
  onRoutes: (routes: OptimizationRoute[], complete: boolean, historyStatus?: string) => void,
): Promise<void> {
  if (!response.ok) throw new Error(`Comparison HTTP ${response.status}`);
  if (!response.body) throw new Error('Comparison response has no body');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let completed = false;
  const consume = (line: string) => {
    if (!line.trim()) return;
    const message = JSON.parse(line) as ComparisonMessage;
    if (completed) throw new Error('Unexpected data after comparison completion');
    if (message.type === 'error') throw new Error(message.error || 'Comparison failed');
    if (!['routes', 'complete'].includes(message.type) || !Array.isArray(message.routes)) {
      throw new Error('Invalid comparison response');
    }
    completed = message.type === 'complete';
    onRoutes(message.routes, completed, message.meta?.historyStatus);
  };
  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      let newline: number;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        consume(buffer.slice(0, newline));
        buffer = buffer.slice(newline + 1);
      }
      if (done) break;
    }
    if (buffer.trim()) consume(buffer);
    if (!completed) throw new Error('Comparison stream interrupted');
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
}
