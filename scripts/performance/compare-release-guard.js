import assert from 'node:assert/strict';
import { args,integer,login,saveReport,withServer } from './support.js';
import { withRuntimeFixture } from './split-fixture.js';
import { runReadinessWorkload,summarizeRequests } from './readiness-workload.js';
import { completeOfflineMigration } from './controlled-release-flow.js';
import { prepareRelease,setReleaseAdmission } from '../../lib/release-rehearsal.js';

const options=args();
const orders=integer(options.orders,1000,1,25000);
const seconds=integer(options.seconds,36,18,3600);
const schedule={coverage:'extended',runtimeSplitComparison:true,mixedSeconds:seconds,
  idleSeconds:2,writeIntervalSeconds:18,masterSamples:0};
const report={orders,seconds,resourceLimitsEnforced:false,cases:{}};
for(const controlled of [false,true]) {
  const name=controlled?'controlled':'plain-split';
  const data={events:[],phases:{},assertions:{}};
  const result=report.cases[name]={state:'Incomplete'};
  try {
    await withRuntimeFixture({orders,jobs:96,storage:controlled?'legacy':'split',...(controlled?{rehearsal:'migration'}:{})},async(url,fixture)=>{
      const perform=async(database,releaseId)=>{
        await withServer(database,{storage:'split',releaseId,profiling:false},async({origin})=>{
          await runReadinessWorkload(origin,url,{...fixture,storage:{...fixture.storage,mode:'split'}},schedule,data);
        });
      };
      if(!controlled)return perform(url);
      const release=await prepareRelease(url);
      try{
        await completeOfflineMigration(url);
        await setReleaseAdmission(url,'validation');
        await withServer(release.urls.validation,{storage:'split',releaseId:release.id,releaseAccess:'validation',profiling:false},async({origin})=>{
          const owner=await login(origin);
          assert.equal((await owner.request('/api/order-history/'+fixture.oldestId)).status,200);
        });
        await setReleaseAdmission(url,'open');
        await perform(release.urls.split,release.id);
      }finally{await release.close();}
    });
    const duration=data.phases.mixed.endAt-data.phases.mixed.startAt;
    result.stats=summarizeRequests(data.events,'mixed',duration);
    result.missed=Object.fromEntries(Object.entries(data.scheduleRequired??{}).map(([op,count])=>
      [op,Math.max(0,count-(result.stats.operations[op]?.attempted??0))]));
    result.assertions=data.assertions;
    result.failures=data.events.filter(e=>e.status!=='ok').map(({name,status,code})=>({name,status,code}));
    const a=result.assertions;
    result.state=result.failures.length || Object.values(result.missed).some(Boolean) ||
      ![a.permissionDenied,a.orders?.reconciled,a.cash,a.deposit,a.stock?.manual,a.stock?.retail,a.invoiceUnique].every(v=>v===true)
      ? 'Failed' : 'Passed';
  } catch(error) {
    result.state='Failed';
    result.error={name:error.name,code:error.code??null,message:error.message.slice(0,120)};
  }
}
await saveReport('phase-2a6-release-guard-comparison',options,report);
if(Object.values(report.cases).some(c=>c.state!=='Passed'))process.exitCode=1;
