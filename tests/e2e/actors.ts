import {expect,type APIRequestContext} from '@playwright/test'
import {randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'

export const root='/api/v1/'
export const address={name:'江予',phone:'10000000001',province:'北京市',city:'北京',district:'海淀区',detail:'夏木路十二号院',tag:'家',primary:true}
export async function actor(r:APIRequestContext,name:string){
  let csrf=''
  async function call(path:string,method='GET',data?:object,expected?:number|number[]){
    const res=await r.fetch(root+path,{method,data,headers:{'x-csrf-token':csrf}})
    if(Array.isArray(expected))expect(expected,path).toContain(res.status())
    else if(expected)expect(res.status(),path).toBe(expected)
    else expect(res.ok(),path+' HTTP '+res.status()).toBeTruthy()
    return res.status()===204?null:res.json()
  }
  const s=await call('session')
  csrf=s.csrf
  const email=randomUUID()+'@example.test'
  const ticket=await call('auth/register','POST',{email,password:'1',confirm:'1',agreementVersion:s.agreementVersion})
  await call('auth/complete','POST',ticket)
  const current=await call('session')
  csrf=current.csrf
  await call('me/profile','PATCH',{name,avatar:['微雨','清和','阿澈'].includes(name)?['微雨','清和','阿澈'].indexOf(name):name.length,bio:'喜欢在旅途中读书'})
  const publish=async(title:string,mode='DRIFT',author='沈从文')=>(await call('books','POST',{title,mode,author,category:'文学',province:'浙江省',city:'杭州',requestId:randomUUID(),conditions:['无问题'],photos:[],note:'愿你在下一座城也能读到这片风景。'})).bookNo as string
  const context=(no:string)=>call('me/books/'+no+'/context')
  const join=(no:string,status?:number)=>call('books/'+no+'/queue/me','POST',{},status)
  const leave=async(no:string,status?:number)=>call('books/'+no+'/queue/me?entryId='+(await context(no)).entryId,'DELETE',undefined,status)
  const candidate=async(no:string,last?:any)=>(await call('books/'+no+'/candidates'+(last?'?after='+last.entryId+'&previous='+last.position:''))).candidate
  const invite=(no:string,c:any,addressId?:string,expected?:number|number[])=>call('books/'+no+'/cycles','POST',{entryId:c.entryId,position:c.position,revision:c.revision,addressId},expected)
  return {email,call,publish,join,leave,candidate,invite,context,id:current.user.publicId as string}
}
export function fixture(sql:string){
  const schema=process.env.SHUYU_TEST_SCHEMA||''
  if(!/^test_ci_[0-9a-f]{12}$/.test(schema))throw Error('Only run with ops/run-web.ps1 -Test')
  execFileSync('psql',['-X','-w','-h','127.0.0.1','-p','55438','-U','shuyu','-d','shuyu','-v','ON_ERROR_STOP=1'],{
    input:sql,env:{...process.env,PGPASSWORD:readFileSync('.local/db-app-password','utf8').trim(),PGCLIENTENCODING:'UTF8',PGOPTIONS:'-c search_path='+schema}
  })
}
