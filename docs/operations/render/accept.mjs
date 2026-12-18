export const duration=7200;
export function decide(report,summary,elapsed){
  const a=report.assertions;
  const required=['cart','cart-edit','bootstrap','order-create','order-edit','payment','project-status','pic','stock','master-edit','post-commit-price','login','customer','report','deposit','backup','invoice-lookup','customer-suggestions'];
  const schedule=report.scheduleRequired||{};
  const missed=Object.entries(schedule).filter(([key,n])=>(summary[key]?.succeeded||0)<n).map(([key])=>key);
  const valid=elapsed>=duration*1000 && elapsed<=(report.phases.mixed.endAt-report.phases.mixed.startAt) &&
    !missed.length && ['payment','pic','project-status'].every(k=>schedule[k]===400) &&
    required.every(k=>summary[k]?.succeeded>0) && report.events.length>0 && report.events.every(x=>x.status==='ok') &&
    Object.keys(report.proof||{}).length===3 &&
    [a.permissionDenied,a.orders?.reconciled,a.stock?.manual,a.stock?.retail,a.deposit,a.cash,a.invoiceUnique].every(x=>x===true);
  return {workload:valid?'PASS':'FAIL',missed};
}
