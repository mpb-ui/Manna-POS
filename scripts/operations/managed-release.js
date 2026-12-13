import { createManagedReleaseOperator } from '../../lib/managed-release-operator.js';

const [command,...args]=process.argv.slice(2);
try {
  const operator=createManagedReleaseOperator();
  const m=operator.migration;
  const steps={
    'verify-tls':()=>operator.verify(),
    enrol:()=>operator.enrol(args),
    admission:()=>operator.admission(args[0]),
    preflight:()=>m.preflight(),
    status:()=>m.status(),
    install:()=>m.install({offline:true}),
    snapshot:()=>m.snapshot(),
    backfill:()=>m.backfill(),
    replay:()=>m.replay(),
    fence:()=>m.fence(),
    cutover:()=>m.cutover(),
    reopen:()=>m.reopen(),
    'rollback-no-writes':()=>m.rollbackWithoutWrites(),
    'fence-recovery':()=>m.fenceRecovery()
  };
  const expected=command==='enrol'?3:command==='admission'?1:0;
  if (!Object.hasOwn(steps,command) || args.length!==expected) throw new Error('Unknown managed release command or arguments.');
  const report=await steps[command]();
  console.log(JSON.stringify(report,null,2));
  if (report.blockers?.length) process.exitCode=2;
} catch(error) {
  console.error(error.code?'Managed operator stopped ('+error.code+'). Check committed state before retry.':error.message);
  process.exitCode=1;
}
