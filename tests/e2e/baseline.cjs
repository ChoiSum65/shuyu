const {chromium,request}=require('@playwright/test')
const {randomUUID}=require('node:crypto')
const {writeFileSync}=require('node:fs')
const result={}
async function run(){
  if(!/^test_ci_[0-9a-f]{12}$/.test(process.env.SHUYU_TEST_SCHEMA||''))throw Error('Use -Baseline')
  const client=await request.newContext({baseURL:'http://127.0.0.1:18080/api/v1/'})
  async function call(path,method='GET',data,headers={}){
    const res=await client.fetch(path,{method,data,headers})
    if(!res.ok())throw Error(path+' failed '+res.status())
    const body=await res.text()
    await res.dispose()
    return body?JSON.parse(body):null
  }
  const {stats}=await call('home')
  if(stats.books!==10000)throw Error('Unexpected baseline dataset')
  const {csrf,agreementVersion}=await call('session')
  const headers={'x-csrf-token':csrf}
  const ticket=await call('auth/register','POST',{email:randomUUID()+'@example.test',password:'2',confirm:'2',agreementVersion},headers)
  await call('auth/complete','POST',ticket,headers)
  headers['x-csrf-token']=(await call('session')).csrf
  const samples={
    home:()=>call('home?theme=live'),
    library:()=>call('books?status=NO_QUEUE&category='+encodeURIComponent('文学')),
    detail:()=>call('books/B00003821'),
    publish:()=>call('books','POST',{requestId:randomUUID(),title:'副本',author:'云帆',province:'广东省',city:'深圳',category:'文学',mode:'DRIFT',conditions:[],photos:[],note:''},headers)
  }
  const browser=await chromium.launch({channel:process.env.PW_CHANNEL||'chrome'})
  try{
    for(const path of ['/','/books/B00003821']){
      const rows=[]
      for(let n=0;n<10;n++){
        const p=await browser.newPage({viewport:{width:1440,height:900}})
        await p.addInitScript(()=>{
          window.metrics={lcp:0,cls:0}
          new PerformanceObserver(e=>{for(const v of e.getEntries())window.metrics.lcp=v.startTime}).observe({type:'largest-contentful-paint',buffered:true})
          new PerformanceObserver(e=>{for(const v of e.getEntries())if(!v.hadRecentInput)window.metrics.cls+=v.value}).observe({type:'layout-shift',buffered:true})
        })
        const res=await p.goto('http://127.0.0.1:3000'+path)
        if(!res.ok())throw Error('SSR failed')
        await p.waitForSelector(path==='/'?'.hp-panel':'.reader')
        await p.waitForLoadState('networkidle')
        await p.waitForFunction(()=>window.metrics.lcp>0)
        rows.push(await p.evaluate(()=>window.metrics))
        await p.close()
      }
      result[path]=rows
      console.log(path,rows.map(r=>r.lcp),Math.max(...rows.map(r=>r.cls)))
    }
  }finally{await browser.close()}
  for(const [key,fn] of Object.entries(samples)){
    for(let i=0;i<5;i++)await fn()
    const ms=[]
    for(let i=0;i<100;i++){
      const start=performance.now()
      await fn()
      ms.push(Math.round((performance.now()-start)*10)/10)
    }
    result[key]=ms
    console.log(key,'p95',ms.slice().sort((a,b)=>a-b)[94])
  }
  await client.dispose()
  writeFileSync('.local/baseline.json',JSON.stringify(result,null,2))
}
run().catch(e=>{console.error(e);process.exitCode=1})
