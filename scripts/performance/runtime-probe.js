import { monitorEventLoopDelay, performance } from 'node:perf_hooks';

const delay = monitorEventLoopDelay({ resolution: 10 });
delay.enable();
const milliseconds = ns => ns / 1e6;

process.on('message', message => {
  if (message !== 'sample') return;
  process.send?.({
    cpu: process.cpuUsage(),
    memory: process.memoryUsage(),
    elu: performance.eventLoopUtilization(),
    eventLoopDelayMs: delay.count
      ? { samples: delay.count, p50: milliseconds(delay.percentile(50)), p95: milliseconds(delay.percentile(95)), max: milliseconds(delay.max) }
      : null
  });
  delay.reset();
});
