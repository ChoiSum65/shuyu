// Only the fixed loopback rehearsal gateway is allowed. Handle Secure cookies explicitly
// in this HTTP client. Browser TLS enforcement is a separate staging check.
const assert=require('node:assert/strict')
const {randomUUID,createHash}=require('node:crypto')
const {readFileSync,writeFileSync}=require('node:fs')
const stage=process.argv[2]
assert(['seed','rollback','verify'].includes(stage))
const file=process.argv[3]+'/synthetic.json'
const init=stage==='seed'
const state=init?{users:[]} : JSON.parse(readFileSync(file))
const password=process.env.LAB_LOGIN
assert(password && password.length===18)
const root='http://127.0.0.1:3007/api/v1/'
const address={name:'验收员',phone:'10000000001',province:'北京市',city:'北京',district:'海淀区',detail:'验收专用合成路七号',tag:'家',primary:true}
const sha=data=>createHash('sha256').update(data).digest('hex')
let requestId
async function client(index){
  let cookie='',csrf=''
  async function call(path,method='GET',data,status){
    const binary=Buffer.isBuffer(data)
    const res=await fetch(root+path,{method,redirect:'error',headers:{cookie,'x-csrf-token':csrf,
      'content-type':binary?'image/jpeg':'application/json'},body:binary?data:JSON.stringify(data)})
    if(status?res.status!==status:!res.ok)throw Error(method+' '+path.split('/')[0]+' '+res.status+' '+(await res.json()).code)
    for(const value of res.headers.getSetCookie()){
      assert.match(value,/^SHUYU=.*;.*Secure.*HttpOnly.*SameSite=Lax/i)
      cookie=value.split(';')[0]
    }
    const id=res.headers.get('x-request-id')
    assert.match(id,/^[a-f0-9-]{36}$/)
    requestId=id
    if(res.status===204)return
    return res.json()
  }
  const s=await call('session')
  assert(s.strictPassword && !s.user && cookie)
  csrf=s.csrf
  if(index===undefined)return {call}
  if(init)state.users[index]=randomUUID()+'@example.test'
  const ticket=await call('auth/'+(init?'register':'login'),'POST',{email:state.users[index],password:password,confirm:password,agreementVersion:s.agreementVersion})
  await call('auth/complete','POST',ticket)
  const logged=await call('session')
  csrf=logged.csrf
  if(init)await call('me/profile','PATCH',{name:['海风','微光','夏雨'][index],avatar:index,bio:'在途中'})
  async function publish(title,photos=[]){
    const body={title,photos,mode:'DRIFT',author:'沈从文',category:'文学',province:'浙江省',city:'杭州',requestId:randomUUID(),conditions:['无问题'],note:'愿我们在路上相遇。'}
    return (await call('books','POST',body)).bookNo
  }
  const join=no=>call('books/'+no+'/queue/me','POST',{})
  async function invite(no,recipient,accept=true){
    await recipient.join(no)
    const {candidate}=await call('books/'+no+'/candidates')
    const {entryId,position,revision}=candidate
    const t=await call('books/'+no+'/cycles','POST',{entryId,position,revision})
    if(!accept)return t
    const addr=await recipient.call('me/addresses','POST',address)
    return recipient.call('cycles/'+t.cycleId+'/accept','POST',{addressId:addr.id})
  }
  async function hand(t,to){
    const d=await call('legs/'+t.legId+'/dispatch','POST',{method:'IN_PERSON',addressVersion:t.addressVersion})
    if(to)await to.call('legs/'+t.legId+'/confirm','POST',{revision:d.delivery.revision})
  }
  async function archive(no,action){
    const path='me/books/'+no+'/archive'
    const {revision}=await call(path)
    await call(path,'POST',{action,revision,reason:'书丢失了'})
  }
  return {call,publish,invite,join,hand,archive,id:logged.user.publicId}
}
async function photo(){
  const res=await fetch(root+'media/'+state.image)
  assert.equal(res.status,200)
  return sha(Buffer.from(await res.arrayBuffer()))
}
async function main(){
  const guest=await client()
  await guest.call('me','GET',undefined,401)
  for(const path of ['actuator/health','api/v1/debug/clock','api/v1/fixtures','api/v1/reset','api/v1/actuator/metrics']){
    const res=await fetch(new URL('/'+path,root),{redirect:'manual'})
    if(path.startsWith('actuator/')){
      assert.equal(res.status,302)
      assert.equal(res.headers.get('location'),'/')
    }else assert.equal(res.status,404,path)
  }
  const basic=await fetch('http://127.0.0.1:18087/api/v1/me',{headers:{authorization:'Basic '+Buffer.from('holder:sample').toString('base64')}})
  assert.equal(basic.status,401)
  assert.equal(basic.headers.get('www-authenticate'),null)
  const filter=await guest.call('books?status=NO_QUEUE')
  assert.equal(filter.noQueue,stage!=='rollback')
  assert.equal(filter.fallback,stage==='rollback')
  await guest.call('auth/register','POST',{email:'check@example.test',password:'1',confirm:'1'},422)
  const [a,b,c]=await Promise.all([0,1,2].map(client))
  const balances=()=>Promise.all([a,b,c].map(async x=>{const {credits,used}=await x.call('me');return [credits,used]}))
  if(init){
    await b.publish('月光')
    state.own=await c.publish('空山')
    state.deleted=await a.publish('远行')
    await a.archive(state.deleted,'UNLIST')
    await a.archive(state.deleted,'DELETE')
    state.anon=await a.publish('春潮')
    await a.hand(await a.invite(state.anon,b),b)
    await a.archive(state.anon,'ANONYMIZE')
    const start=performance.now()
    await a.call('editions/lookup?isbn=9780140328721','GET',undefined,503)
    const mid=performance.now()
    const {id}=await a.call('media','POST',readFileSync('frontend/web/public/art/lake.jpg'))
    state.uploadMs=Math.round(performance.now()-mid)
    state.disabledLookupMs=Math.round(mid-start)
    state.image=id
    state.book=await a.publish('渡口',[id])
    state.hash=await photo()
    const t=await a.invite(state.book,b)
    state.cycle='cycles/'+t.cycleId
    state.balances=await balances()
  }
  await guest.call('books/'+state.deleted,'GET',undefined,404)
  const pub=await guest.call('books/'+state.anon)
  assert(!JSON.stringify(pub).includes(a.id))
  assert.equal(pub.stations[0].readerId,null)
  assert.equal(pub.stations[0].reader,'某位读者')
  assert.equal(await photo(),state.hash)
  const book=await guest.call('books/'+state.book)
  assert(!JSON.stringify(book).includes(address.detail))
  if(stage!=='verify'){
    assert.deepEqual(await balances(),state.balances)
    const t=await a.call(state.cycle)
    assert(JSON.stringify(t).includes(address.detail))
    assert(JSON.stringify(await b.call(state.cycle)).includes(address.detail))
    await c.call(state.cycle,'GET',undefined,403)
    if(stage==='rollback'){
      await a.hand(t,b)
      state.queue=await b.publish('溪流')
      await a.join(state.queue)
      await c.join(state.queue)
      await b.invite(await b.publish('原野'),a,false)
      await a.hand(await a.invite(await a.publish('山风'),c))
      await c.archive(state.own,'UNLIST')
      assert((await c.call('me')).quota.graceUntil)
    }
    writeFileSync(file,JSON.stringify(state))
  }else{
    assert.equal(book.stations.at(-1).readerId,b.id)
    assert.equal((await guest.call('books/'+state.queue)).queueSize,1)
    await a.call('media','POST',Buffer.from('invalid'),422)
  }
  console.log(stage+' passed request='+requestId)
}
main().catch(e=>{console.error(e.message,e.stack.split('\n').filter(l=>l.trim().startsWith('at ')).join('\n'));process.exitCode=1})
