<script setup lang="ts">
import {statusLabel,type Mine,type Profile} from '@shuyu/client-core'
const props=defineProps<{profile:Profile,mine?:Mine}>()
const emit=defineEmits<{changed:[]}>()
const reader=computed(()=>props.profile.reader)
const {panel,user}=useAccount()
const tasks=computed(()=>new Map(props.mine?.tasks.map(t=>[t.bookNo,t])))
function openTask(no:string){
  const task=tasks.value.get(no)
  if(task)void navigateTo('/transfers/'+task.cycleId+'?book='+no)
}
const route=useRoute()
const router=useRouter()
const back=ref('首页')
onMounted(()=>{
  const path=String(history.state?.back||'')
  back.value=sourceName(safePath(path))
})
function goBack(){
  if(history.state?.back&&!/^\/(login|register)/.test(history.state.back))router.back()
  else void navigateTo('/')
}
const tools=computed(()=>[
  ['shelf','我的书架','/shelf/mine',props.mine?.shelf.length],['heart','我想读的','/shelf/waiting',props.mine?.waiting.length],
  ['bookmark','我的收藏','/shelf/saved',props.mine?.saved.length],['mail','消息中心','/messages',props.mine?.unread||''],
  ['pin','地址管理','/me/addresses','']
] as const)
const tabs={all:'全部',sent:'放出的',received:'接过的',notes:'留言'}
const tab=computed(()=>Object.hasOwn(tabs,String(route.query.tab))?route.query.tab as keyof typeof tabs:'all')
const entries=computed(()=>props.profile.entries.filter(e=>tab.value==='all'||(tab.value==='notes'?e.note:tab.value==='sent'?e.kind==='PUBLISH':e.kind==='RECEIVE')))
const empty=computed(()=>({all:props.mine?'从放出第一本书开始':'暂时没有公开足迹',sent:'还没有放出过书',received:'还没有接过书',notes:'暂时没有公开留言'})[tab.value])
const publish=computed(()=>props.mine&&['all','sent'].includes(tab.value))
const editing=ref(false)
const eraseNo=ref('')
function filter(key:string){
  const top=window.scrollY
  void router.replace({query:key==='all'?{}:{tab:key}}).then(()=>requestAnimationFrame(()=>window.scrollTo(0,top)))
}
</script>
<template>
<main class="container">
  <div class="rp-page">
    <nav class="rp-nav"><button @click="goBack"><Glyph name="back" :size="17"/>返回{{ back }}</button>
      <NuxtLink v-if="mine" class="rp-link rp-preview" :to="'/readers/'+reader.publicId"><Glyph name="eye" :size="17"/>查看公开主页</NuxtLink>
      <NuxtLink v-else-if="user?.publicId===reader.publicId&&back!=='个人主页'" to="/me">我的主页<Glyph name="arrow"/></NuxtLink>
    </nav>
    <section class="rp-banner"><Postmark/><div class="rp-portrait"><Face :index="reader.avatar"/></div>
      <div class="rp-info">
        <div class="rp-name"><h1>{{ reader.name }}</h1><button v-if="mine" class="rp-edit" @click="editing=true"><Glyph name="pencil" :size="15"/>编辑资料</button></div>
        <p v-if="reader.bio">{{ reader.bio }}</p><button v-else-if="mine" class="rp-write" @click="editing=true">写一句话，介绍自己的阅读喜好</button>
        <div class="rp-numbers"><span>放出<b>{{ profile.sent }}</b>本</span><span>接过<b>{{ profile.received }}</b>本</span><span title="参与过的书所到过的城市">途经<b>{{ profile.places }}</b>城</span></div>
      </div>
    </section>
    <div class="rp-body" :class="{'rp-solo':!mine&&!profile.peers.length}">
      <div class="rp-column">
        <QueueNotice v-if="mine" :mine="mine"/>
        <div v-if="mine?.tasks.length" class="rp-pending">
          <button v-for="task in mine.tasks" :key="task.cycleId" @click="openTask(task.bookNo)">
            <Glyph name="mail"/><b class="ellipsis">《{{task.title}}》</b><span>{{task.label}}<Glyph name="arrow"/></span>
          </button>
        </div>
        <section class="rp-journal">
          <div class="rp-heading"><h2>漂流足迹</h2><div role="group" aria-label="筛选足迹">
            <button v-for="(label,key) in tabs" :key="key" :aria-pressed="key===tab" @click="filter(key)">{{ label }}</button>
          </div></div>
          <ol v-if="entries.length">
            <li v-for="(e,i) in entries" :key="e.bookNo+i" class="rp-entry">
              <div class="rp-event"><span><Glyph :name="e.kind==='PUBLISH'?'boat':'book'" :size="17"/></span>{{ e.kind==='PUBLISH'?'放出一本书':'接过一本书' }}<i/>{{ e.city }}<time>{{ e.day.replaceAll('-','.') }}</time>
                <button v-if="mine?.erasable.includes(e.bookNo)" class="mx-erase" :aria-label="'抹除我在《'+e.title+'》中的痕迹'" @click="eraseNo=e.bookNo"><Glyph name="erase" :size="15"/>抹除痕迹</button>
              </div>
              <article class="rp-volume">
                <NuxtLink class="rp-book" :to="'/books/'+e.bookNo" :aria-label="'查看《'+e.title+'》'">
                  <div class="stage"><BookCover :book="e"/></div>
                  <div class="rp-description"><div><h3>{{ e.title }}</h3><em>{{ e.mode==='LOAN'?'借阅':'漂流' }}</em></div>
                    <p>{{ e.author }}</p><blockquote v-if="e.note">{{ e.note }}</blockquote>
                  </div>
                </NuxtLink>
                <div class="rp-where">{{ statusLabel[e.publicStatus] }}<i/>{{ e.currentCity }}<i/>{{ e.trips }} 次接力<button v-if="tasks.has(e.bookNo)" class="text-link" @click="openTask(e.bookNo)">{{tasks.get(e.bookNo)?.label}}<Glyph name="arrow" :size="16"/></button><NuxtLink v-else :to="'/books/'+e.bookNo">查看详情<Glyph name="arrow" :size="16"/></NuxtLink></div>
              </article>
            </li>
          </ol>
          <div v-else class="rp-empty"><Glyph name="book" :size="35"/><h3>{{ empty }}</h3>
            <template v-if="publish"><p>选一本读完的书，留几句话给下一位读者。</p><button class="pill solid" @click="navigateTo('/publish')">放一本书</button></template>
            <button v-else-if="tab==='all'||mine&&tab==='received'" class="text-link" @click="navigateTo('/library')">去逛书库<Glyph name="arrow"/></button>
            <button v-else class="text-link" @click="filter('all')">查看全部足迹<Glyph name="arrow"/></button>
          </div>
        </section>
      </div>
      <aside v-if="mine" class="rp-tools" aria-label="个人管理">
        <div class="rp-limits"><span>想读名额<b>{{ mine.used }} / 2</b></span><button @click="panel='credit'">珍藏资格<b>{{ mine.credits }} 次</b></button></div>
        <div><button v-for="[icon,label,path,n] in tools" :key="path" :data-act="icon==='mail'?'inbox':undefined"  @click="navigateTo(path)"><Glyph :name="icon" :size="19"/>{{ label }}<small>{{ icon==='mail'&&Number(n)>99?'99+':n }}</small><Glyph name="right" :size="15"/></button></div>
      </aside>
      <aside v-else-if="profile.peers.length" class="rp-peers"><h2>读过同一本书</h2>
        <NuxtLink v-for="p in profile.peers" :key="p.publicId" :to="'/readers/'+p.publicId" class="rp-link"><Face :index="p.avatar"/><div><b class="ellipsis">{{ p.name }}</b><p class="ellipsis">《{{ p.title }}》</p></div><Glyph name="right"/></NuxtLink>
      </aside>
    </div>
  </div>
  <ArchiveDialog v-if="mine&&eraseNo" :no="eraseNo" @close="eraseNo=''" @changed="eraseNo='';emit('changed')"/>
  <ProfileEdit v-if="editing&&mine" :reader="reader" @close="editing=false" @saved="editing=false;emit('changed')"/>
</main>
</template>
