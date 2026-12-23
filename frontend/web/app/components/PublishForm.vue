<script setup lang="ts">
import {BOOK_CATEGORIES,bookCategory,isbn13,type Lookup,type Draft,type Created,type Regions,type Book} from '@shuyu/client-core'
const route=useRoute()
const {api,toast,epoch}=useAccount()
const {refreshRelations,source}=useReading()
const savedDraft=useState('publishDraft',()=>({
  data:{requestId:crypto.randomUUID() as string,isbn:'',title:'',author:'',publisher:'',year:'',category:'',
    province:'',city:'',mode:'DRIFT',conditions:['无问题'],conditionNote:'',photos:[] as string[],note:''} satisfies Draft,
  auto:{} as Record<string,string>,cover:null as string|null,expanded:false,matched:''
}))
const draft=savedDraft.value
const d=draft.data
const form=ref<HTMLFormElement>()
const uploading=ref(false)
const saving=ref(false)
const fetching=ref(false)
const info=ref('')
const problem=ref({field:'',message:''})
const from=ref('/library')
const caption=computed(()=>sourceName(from.value))
const {data:area,error,refresh}=useFetch<Regions>('/api/v1/regions',{server:false,retry:0})
const provinces=computed(()=>[...new Set(area.value?.items.map(r=>r.province))])
const cities=computed(()=>area.value?.items.filter(r=>r.province===d.province).map(r=>r.city)??[])
const title=computed(()=>d.title.trim().replace(/^《(.*)》$/,'$1').trim())
let revision=0
let active=true
onMounted(()=>{
  from.value=safePath(history.state?.back,'/library')
})
onBeforeUnmount(()=>{active=false;revision++})
function invalidate(){
  if(fetching.value)info.value='已保留手填内容，需要时可重新查询。'
  fetching.value=false
  revision++
}
const keys=['title','author','publisher','year','category'] as const
function changed(name:string){
  if(name===problem.value.field)problem.value={field:'',message:''}
  if(name==='isbn'){
    invalidate()
    info.value=''
    if(draft.matched!==isbn13(d.isbn)){
      for(const k of keys)if(draft.auto[k]!==undefined&&draft.auto[k]===d[k])d[k]=''
      draft.auto={}
      draft.matched=''
      draft.cover=null
    }
  }else if(keys.some(k=>k===name)){invalidate();delete draft.auto[name]}
}
function fail(field:string,message:string){
  problem.value={field,message}
  const el=form.value?.elements.namedItem(field) as HTMLElement|null
  if(field==='category')form.value?.querySelector<HTMLInputElement>('input[name=category]')?.focus()
  else el?.focus?.()
}
function checkNumber(){
  const code=isbn13(d.isbn)
  if(!code)fail('isbn','ISBN 有误，请检查位数和校验码，或清空后手动填写。')
  return code
}
async function lookup(){
  if(fetching.value||saving.value||!d.isbn.trim())return
  const code=checkNumber()
  if(!code)return
  d.isbn=code
  const version=++revision
  fetching.value=true
  info.value=''
  try{
    const {edition}=await api<Lookup>('editions/lookup?isbn='+code)
    if(version!==revision)return
    if(!edition){info.value='没有找到这本书，核对书号或直接手动填写即可。';return}
    for(const k of keys)if(edition[k]){
      if(k==='category'&&d.category&&!draft.auto.category)continue
      d[k]=k==='category'?bookCategory(edition[k]):edition[k]
      draft.auto[k]=d[k]
    }
    draft.cover=edition.coverKey
    draft.matched=code
    draft.expanded=true
    info.value=edition.author?'已填入书目信息，请核对后上架。':'已填入书名，请补充作者并核对其他信息。'
    problem.value={field:'',message:''}
  }catch{if(version===revision)info.value='暂时无法查询，可以重试或手动填写。'}
  finally{if(version===revision)fetching.value=false}
}
function condition(c:string){
  d.conditions=d.conditions.includes(c)?d.conditions.filter(v=>v!==c):c==='无问题'?[c]:[...d.conditions.filter(v=>v!=='无问题'),c]
}
function leave(discard=false){
  if(saving.value)return
  if(discard){
    for(const id of d.photos)void api('media/'+id,'DELETE').catch(()=>{})
    clearNuxtState('publishDraft')
  }
  if(history.state?.back===from.value)history.back()
  else void navigateTo(from.value)
}
async function publish(){
  if(uploading.value||saving.value)return
  invalidate()
  if(d.isbn.trim()&&!checkNumber())return
  if(!title.value)return fail('title','请填写书名')
  if(!d.author.trim())return fail('author','请填写作者')
  if(d.year&&!/^\d{4}$/.test(d.year)){draft.expanded=true;return fail('year','请输入四位出版年份')}
  if(!bookCategory(d.category))return fail('category','请选择图书分类')
  if(!d.province)return fail('province','请选择所在省份')
  if(!d.city)return fail('city','请选择所在城市')
  const version=epoch.value
  saving.value=true
  try{
    // A draft survives navigation. Only this entry point may resume a queue request.
    const target=typeof route.query.resume==='string'&&/^B\d{8}$/.test(route.query.resume)?route.query.resume:''
    const {bookNo}=await api<Created>('books','POST',{...d,conditionNote:d.conditions.includes('其他')?d.conditionNote:''})
    await refreshRelations()
    if(version!==epoch.value)return
    let destination='/books/'+bookNo
    if(target){
      const book=await $fetch<Book>('/api/v1/books/'+target).catch(()=>null)
      if(book&&isLive(book))destination='/books/'+target+'?intent=join'
    }
    if(version!==epoch.value)return
    if(active){
      source.value={path:'/library',top:0,anchor:bookNo}
      await navigateTo(destination,{replace:true})
      toast(target?'已上架《'+title.value+'》':'已放入书库，可在「我的书架」查看')
    }
    clearNuxtState('publishDraft')
  }catch(e){
    const p=failure(e)
    fail(p.field,p.message)
  }finally{saving.value=false}
}
</script>
<template>
<main class="container"><section class="pub-page">
  <nav class="book-nav"><button @click="leave()"><Glyph name="back" :size="17"/>返回{{caption}}</button></nav>
  <h1 id="pub-title">放一本书<LaunchArt/></h1>
  <form id="new-book" ref="form" autocomplete="off" novalidate @submit.prevent="publish" @input="changed(($event.target as HTMLInputElement).name)">
    <div class="pub-fields">
      <div class="pub-info">
        <div class="pub-isbn"><label for="pub-code">ISBN <small>选填</small></label>
          <div class="pub-lookup"><span><Glyph name="barcode" :size="20"/><input id="pub-code" v-model="d.isbn" name="isbn" type="text" placeholder="输入 10 位或 13 位 ISBN" enterkeyhint="search" @keydown.enter.prevent="!$event.isComposing&&lookup()"/></span>
            <button class="pub-fetch" type="button" :disabled="!d.isbn.trim()||fetching||saving" @click="lookup"><Glyph name="search" :size="17"/><span>{{fetching?'查询中…':'查询并填入'}}</span></button>
          </div>
          <p id="pub-result" role="status" :class="{bad:problem.field==='isbn'}">{{problem.field==='isbn'?problem.message:info}}</p>
        </div>
        <div class="pub-pair">
          <label>书名<input v-model="d.title" type="text" name="title" placeholder="输入书名" required/></label>
          <label>作者<input v-model="d.author" type="text" name="author" placeholder="输入作者姓名" required/></label>
        </div>
        <button class="edition-toggle text-link" type="button" :aria-expanded="draft.expanded" @click="draft.expanded=!draft.expanded">{{draft.expanded?'收起':'补充'}}出版信息<Glyph :name="draft.expanded?'up':'down'" :size="14"/></button>
        <div v-show="draft.expanded" class="pub-pair pub-edition"><label>出版社<input v-model="d.publisher" name="publisher" type="text" placeholder="输入出版社名称"/></label><label>出版年份<input v-model="d.year" name="year" type="text" placeholder="输入四位年份" inputmode="numeric"/></label></div>
        <fieldset class="pub-cats">
          <legend>图书分类<small v-if="draft.auto.category">已根据 ISBN 推荐，可修改</small><small v-else>单选</small></legend>
          <div>
            <label v-for="name in BOOK_CATEGORIES" :key="name">
              <input v-model="d.category" type="radio" name="category" :value="name" required/>
              <span>{{name}}</span>
            </label>
          </div>
          <p v-if="problem.field==='category'" role="alert" class="book-error">{{problem.message}}</p>
        </fieldset>
        <div class="pub-region">
          <label>所在省份<span class="pub-select"><select v-model="d.province" name="province" @change="d.city=cities.length===1?cities[0]!:''"><option value="">选择省份</option><option v-for="v in provinces" :key="v">{{v}}</option></select><Glyph name="down" :size="17"/></span></label>
          <label>所在城市<span class="pub-select"><select v-model="d.city" name="city" :disabled="!cities.length"><option value="">{{d.province?'选择城市':'请先选择省份'}}</option><option v-for="v in cities" :key="v">{{v}}</option></select><Glyph name="down" :size="17"/></span></label>
        </div>
        <button v-if="error" type="button" @click="refresh()">地区加载失败，点击重试</button>
      </div>
      <fieldset><legend>流转方式</legend><div class="pub-pair pub-modes">
        <label v-for="m in ['DRIFT','LOAN']" :key="m"><input v-model="d.mode" type="radio" name="mode" :value="m"/><span><Glyph :name="m==='DRIFT'?'boat':'book'" :size="24"/><b>{{m==='DRIFT'?'漂流':'借阅'}}</b><small>{{m==='DRIFT'?'读完传给下一位读者':'读完后归还给我'}}</small></span></label>
      </div></fieldset>
      <fieldset><legend>书况 <small>可多选</small></legend><div class="pub-condition">
        <label v-for="c in ['无问题','泛黄','磨损','书写痕迹','其他']" :key="c"><input type="checkbox" name="condition" :checked="d.conditions.includes(c)" @change="condition(c)"/><span><Glyph name="check" :size="15"/>{{c}}</span></label>
      </div><input v-if="d.conditions.includes('其他')" v-model="d.conditionNote" name="conditionNote" type="text" aria-label="其他书况" placeholder="简单描述其他书况（选填）"/></fieldset>
      <label class="pub-note">放书寄语 <small>选填</small><textarea v-model="d.note" name="note" rows="3" placeholder="想对下一位读者说些什么？"/><span class="pub-count">{{Array.from(d.note.trim()).length}} / 500</span></label>
      <p v-if="problem.message&&!['isbn','category'].includes(problem.field)" role="alert" class="book-error">{{problem.message}}</p>
    </div>
    <PhotoField v-model="d.photos" v-model:working="uploading" :locked="saving" :title="title" :author="d.author" :cover-key="draft.cover"/>
    <div class="pub-actions"><button type="submit" class="pill solid" :disabled="saving||uploading||!area">{{saving?'上架中…':'确认上架'}}<Glyph name="arrow"/></button><button type="button" :disabled="saving" @click="leave(true)">取消</button></div>
  </form>
</section></main>
</template>
