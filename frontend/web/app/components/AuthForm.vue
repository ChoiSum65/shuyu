<script setup lang="ts">
import type {Ticket,Book,Mine} from '@shuyu/client-core'
const route=useRoute()
const {refreshRelations}=useReading()
const {session,api,user,refresh,broadcast,panel,busy,resume,toast}=useAccount()
const creating=route.path==='/register'
const switching=route.query.switch==='1'
const from=safePath(route.query.from)
const target=safePath(route.query.to,from)
const intent=useState('intent',()=>({action:'',bookNo:''}))
const action=target==='/books/'+intent.value.bookNo?intent.value.action:''
const book=ref<Book>()
const back=switching?'取消切换':!route.query.from?'先逛逛':from.startsWith('/books/')?'返回书籍详情':from.startsWith('/library')?'返回书库':from.startsWith('/readers/')?'返回读者主页':'返回首页'
const hint=switching?'使用其他账号的邮箱和密码登录。':creating?'用邮箱注册，开启你的第一段图书漂流。':
  target.startsWith('/shelf/')?'登录后，查看你的书架和排队进度。':target==='/publish'?'登录后，就可以放出你的书。':
  target==='/messages'?'登录后，查看你的消息。':target==='/me/addresses'?'登录后，管理你的收件地址。':
  target==='/me'?'登录后，查看和编辑你的个人主页。':target.endsWith('/transfer')?'请登录参与本次传递的账号。':'登录书屿，看看你的书漂到了哪里。'
useHead({title:(creating?'注册':'登录')+' · 书屿'})
const carry=useState('authEmail',()=>'')
const form=reactive({email:carry.value,password:'',confirm:'',agreement:false})
const fields=[
  {key:'email',label:'邮箱',placeholder:'请输入邮箱地址'},
  {key:'password',label:'密码',placeholder:creating?'请设置密码':'请输入密码'},
  {key:'confirm',label:'确认密码',placeholder:'请再次输入密码'}
] as const
const visible=reactive<Record<string,boolean>>({})
const errors=reactive<Record<string,string>>({})
const sending=ref(false)
let revision=0
onMounted(async()=>{
  carry.value=''
  if(action)book.value=await $fetch<Book>('/api/v1'+target).catch(()=>undefined)
})
onBeforeUnmount(()=>{revision++})
watch(form,()=>{
  revision++
  for(const key in errors)delete errors[key]
  if(creating&&form.confirm&&form.password!==form.confirm)errors.confirm='两次输入的密码不一致，请重新输入'
},{flush:'sync'})
function fail(key:string,message:string){
  errors[key]=message
  document.getElementById('au-'+key)?.focus()
}
function other(){
  if(busy.value)return
  revision++
  carry.value=form.email
  void navigateTo({path:creating?'/login':'/register',query:route.query},{replace:true})
}
function cancel(){
  if(busy.value)return
  revision++
  intent.value={action:'',bookNo:''}
  void resume(isPrivate(from)&&!user.value?'/':from)
}
async function submit(){
  if(sending.value||busy.value||!session.value)return
  const email=form.email.trim().toLowerCase()
  if(!/^[^@\s]+@[^@\s.]+(?:\.[^@\s.]+)+$/.test(email)||email.length>254)return fail('email','请输入有效的邮箱地址')
  if(!form.password)return fail('password','请输入密码')
  if(creating&&form.password!==form.confirm)return fail('confirm','两次输入的密码不一致，请重新输入')
  if(creating&&!form.agreement)return fail('agreement','请阅读并同意用户协议和隐私政策')
  sending.value=true
  const current=++revision
  try{
    const ticket=await api<Ticket>('auth/'+(creating?'register':switching&&user.value?'switch':'login'),'POST',{
      email,password:form.password,...(creating?{confirm:form.confirm,agreementVersion:session.value.agreementVersion}:{})
    })
    if(current!==revision)return
    busy.value=true
    await api('auth/complete','POST',ticket)
    await refresh(true)
    broadcast()
    if(!user.value)return
    let message=creating?'注册成功，欢迎加入书屿':'已登录 · '+user.value.name
    if(action==='save'&&book.value){
      try{
        const {saved}=await api<Mine>('me')
        if(saved.includes(book.value.bookNo))message='已在你的收藏中'
        else {
          await api('me/bookmarks/'+book.value.bookNo,'PUT')
          await refreshRelations()
          message='已收藏《'+book.value.title+'》'
        }
      }
      catch{message='收藏未成功，请在书页重试'}
    }
    intent.value={action:'',bookNo:''}
    const destination=switching?(from.startsWith('/books/')||from.startsWith('/transfers/')?from:'/shelf/mine'):
      action&&!book.value?'/':action==='join'?target+'?intent=join':action==='save'?from:target
    await resume(destination)
    toast(message)
  }catch(e){
    if(current===revision){
      const problem=failure(e)
      fail(problem.field||'password',problem.message)
    }
  }finally{sending.value=false;busy.value=false}
}
</script>
<template>
  <main class="au-page">
    <div class="au-art"><IslandBrand/><div class="au-poem" aria-hidden="true">一个人读完，<br>另一个人翻开<span>。</span></div></div>
    <div class="au-form-side">
      <button class="au-back" @click="cancel"><Glyph name="back" :size="16"/>{{ back }}</button>
      <form class="au-form" method="post" novalidate @submit.prevent="submit">
        <h1>{{ creating?'加入书屿':'欢迎回来' }}</h1>
        <div v-if="book" class="au-resume"><BookCover :book="book"/><div><b>{{ book.title }}</b><p>{{ action==='join'?(creating?'注册后，先放一本书即可排队':'登录后继续申请阅读'):(creating?'注册并收藏这本书':'登录后收藏这本书') }}</p></div></div>
        <p v-else class="au-sub">{{ hint }}</p>
        <div v-for="{key,label,placeholder} in fields.slice(0,creating?3:2)" :key="key" class="au-field">
          <div class="au-label"><label :for="'au-'+key">{{ label }}</label><button v-if="!creating && key==='password'" type="button" @click="panel='forgot'">忘记密码？</button></div>
          <div class="au-box"><Glyph :name="key==='email'?'mail':'lock'" :size="19"/>
            <input :id="'au-'+key" v-model="form[key]" :name="key" :type="key==='email'?'email':visible[key]?'text':'password'" :autocomplete="key==='email'?'username':creating?'new-password':'current-password'" autocapitalize="off" spellcheck="false" required :disabled="busy" :placeholder="placeholder" :aria-invalid="!!errors[key]" :aria-describedby="'error-'+key"/>
            <button v-if="key!=='email'" type="button" :aria-label="(visible[key]?'隐藏':'显示')+label" :aria-pressed="!!visible[key]" @click="visible[key]=!visible[key]"><Glyph :name="visible[key]?'eyeOff':'eye'" :size="19"/></button>
          </div><p :id="'error-'+key" class="au-error" role="alert">{{ errors[key] }}</p>
        </div>
        <template v-if="creating">
          <div class="au-agree"><input id="au-agreement" v-model="form.agreement" type="checkbox" :disabled="busy"/><div><label for="au-agreement">我已阅读并同意</label><button type="button" @click="panel='terms'">《用户协议》</button>与<button type="button" @click="panel='privacy'">《隐私政策》</button></div></div>
          <p class="au-error" role="alert">{{ errors.agreement }}</p>
        </template>
        <button class="pill solid wide au-submit" type="submit" :disabled="sending||busy||!session">{{ sending?'请稍候…':creating?'注册并登录':'登录' }}<Glyph name="arrow"/></button>
        <p v-if="!switching" class="au-switch">{{ creating?'已有账号？':'还没有账号？' }}<a :href="creating?'/login':'/register'" @click.prevent="other">{{ creating?'去登录':'注册账号' }}</a></p>
      </form>
      <p class="au-local"><Glyph name="lock" :size="14"/>体验环境，请勿使用常用密码</p>
    </div>
  </main>
</template>
