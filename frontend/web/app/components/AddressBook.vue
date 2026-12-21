<script setup lang="ts">
import type {Address,AddressInput,Addresses,Regions} from '@shuyu/client-core'
const props=defineProps<{picker?:boolean,selected?:string,purpose?:string}>()
const emit=defineEmits<{select:[item:Address],close:[]}>()
const {api,user,toast}=useAccount()
const router=useRouter()
const rows=ref<Address[]>([])
const state=ref<'loading'|'list'|'edit'|'delete'|'error'>('loading')
const item=ref<Address>()
const form=ref<HTMLFormElement>()
const draft=ref<AddressInput>(blank())
const busy=ref(false)
const problem=ref({field:'',message:''})
const {data:area,refresh,error}=useFetch<Regions>('/api/v1/regions',{server:false,retry:0})
const provinces=computed(()=>[...new Set(area.value?.items.map(r=>r.province))])
const cities=computed(()=>area.value?.items.filter(r=>r.province===draft.value.province)??[])
const city=computed(()=>cities.value.find(r=>r.city===draft.value.city))
const districts=computed(()=>city.value?.districts??[])
const chosen=computed(()=>rows.value.find(row=>row.id===props.selected)??rows.value[0])
function blank():AddressInput{
  return {name:'',phone:'',province:'',city:'',district:'',detail:'',tag:'',primary:false}
}
function changeCity(){draft.value.district=districts.value.length===1?districts.value[0]!:''}
function changeProvince(){draft.value.city=cities.value.length===1?cities.value[0]!.city:'';changeCity()}
function edit(row?:Address){
  item.value=row
  if(row){
    const {id,...fields}=row
    draft.value=fields
  }else draft.value={...blank(),primary:!rows.value.length}
  state.value='edit'
  problem.value={field:'',message:''}
}
function cancel(){
  if(busy.value)return
  if(props.picker&&(!rows.value.length||state.value==='list'||state.value==='error'))emit('close')
  else state.value='list'
  item.value=undefined
  draft.value=blank()
}
function back(){
  if(history.state?.back&&!/^\/(login|register)/.test(history.state.back))router.back()
  else void navigateTo('/me')
}
async function load(){
  try{
    rows.value=(await api<Addresses>('me/addresses')).items
    if(!rows.value.length&&props.picker)edit()
    else state.value='list'
  }catch{state.value='error'}
}
onMounted(load)
function invalid(field:string,message:string){
  problem.value={field,message}
  const el=form.value?.elements.namedItem(field) as HTMLElement|null
  el?.focus()
}
async function mutation(op:'save'|'primary'|'delete'|'choose',row?:Address){
  if(busy.value)return
  const path='me/addresses'+(row?'/'+row.id:'')
  busy.value=true
  try{
    if(op==='choose'){
      emit('select',await api<Address>(path))
      return
    }
    if(op==='delete')await api(path,'DELETE')
    else if(op==='primary')await api(path+'/default','PUT')
    else {
      const result=await api<Address>(path,row?'PATCH':'POST',draft.value)
      if(props.picker){emit('select',result);return}
    }
    toast({save:'地址已保存',primary:'已设为默认地址',delete:'地址已删除'}[op])
    await load()
  }catch(e){
    const p=failure(e)
    if(p.field)invalid(p.field,p.message)
    else if((e as {status?:number}).status===404){await load();toast(p.message)}
    else if(state.value==='edit')problem.value=p
    else {state.value='list';toast(p.message)}
  }finally{busy.value=false}
}
function save(){
  const d=draft.value
  if(!city.value&&d.province&&d.city)return invalid('city','请重新选择所在城市')
  if(!area.value)return
  const length=(s:string)=>Array.from(s.trim()).length
  if(length(d.name)<2||length(d.name)>20)return invalid('name','请填写 2–20 字的收件人姓名')
  if(!/^\d{11}$/.test(d.phone.trim()))return invalid('phone','请输入正确的 11 位手机号')
  if(!d.province)return invalid('province','请选择所在省份')
  if(!d.city)return invalid('city','请选择所在城市')
  if(!d.district&&districts.value.length)return invalid('district','请选择所在区县')
  if(length(d.detail)<5||length(d.detail)>60)return invalid('detail','请填写 5–60 字的详细地址')
  void mutation('save',item.value)
}
</script>
<template>
  <section v-if="!picker" class="ab-page" aria-label="地址管理">
    <button class="ab-back" @click="back"><Glyph name="back" :size="17"/>返回</button>
    <div class="ab-head"><h1>地址管理</h1><button v-if="rows.length" class="pill solid" @click="edit()"><Glyph name="plus"/>新增地址</button></div>
    <p class="ab-subtitle">{{ user?.name }}的地址簿 · {{rows.length}} 个地址</p>
    <p v-if="state==='loading'">正在加载…</p>
    <button v-else-if="state==='error'" class="pill outline" @click="load">重新加载</button>
    <template v-else-if="rows.length">
      <div class="ab-cards">
        <article v-for="a in rows" :key="a.id" class="ab-card" :class="{'ab-default':a.primary}">
          <div class="ab-info"><span class="ab-pin"><Glyph name="pin" :size="20"/></span><div><AddressText :item="a"/></div></div>
          <div class="ab-ops">
            <span v-if="a.primary"><Glyph name="check" :size="16"/>默认地址</span>
            <button v-else class="text-link" :disabled="busy" @click="mutation('primary',a)">设为默认</button>
            <button class="text-link" :disabled="busy" @click="edit(a)">编辑</button><button class="ab-danger" :disabled="busy" @click="item=a;state='delete'">删除</button>
          </div>
        </article>
      </div>
      <div class="ab-notice"><Glyph name="info" :size="16"/><p>编辑或删除地址不会更改已确认的收件信息。如需更换还书地址，请在对应的传递详情中修改。</p></div>
    </template>
    <div v-else class="ab-empty"><span class="ab-pin"><Glyph name="pin" :size="25"/></span><h2>还没有收件地址</h2>
      <p>添加一个地址，接书或借出时就能直接选择。</p><button class="pill solid" @click="edit()"><Glyph name="plus"/>新增地址</button></div>
  </section>
  <Sheet v-if="picker&&state==='list'" :title="purpose||'选择收件地址'"  class="ab-modal" :locked="busy" @close="cancel">
    <div class="ab-options">
      <div v-for="a in rows" :key="a.id" class="ab-choice" :class="{'ab-chosen':a===chosen}">
        <button class="ab-select" :aria-pressed="a===chosen" @click="mutation('choose',a)">
          <span class="ab-radio"><Glyph v-if="a===chosen" name="check" :size="13"/></span>
          <span><AddressText :item="a"/></span>
        </button><button class="text-link" @click="edit(a)">编辑</button>
      </div>
      <button class="pill outline wide" @click="edit()"><Glyph name="plus"/>新增地址</button>
    </div>
  </Sheet>
  <Sheet v-else-if="picker&&state==='error'" title="地址加载失败" @close="cancel"><button @click="load">重新加载</button></Sheet>
  <Sheet v-else-if="state==='delete'&&item" title="删除这个地址？" :locked="busy" @close="cancel">
    <p>删除后不影响已确认的收件信息。<template v-if="item.primary&&rows.length>1">最早添加的其他地址将成为默认地址。</template></p>
    <div class="modal-actions"><button class="pill outline" @click="cancel">取消</button><button class="pill solid" style="background:#a44330" :disabled="busy" @click="mutation('delete',item)">确认删除</button></div>
  </Sheet>
  <Sheet v-else-if="state==='edit'" :title="item?'编辑地址':'新增地址'" class="ab-modal" :locked="busy" @close="cancel">
    <form id="ab-form" ref="form" autocomplete="off" novalidate @submit.prevent="save" @input="problem={field:'',message:''}">
      <div class="ab-pair">
        <label>收件人<input v-model="draft.name" name="name" required maxlength="20" placeholder="收件人姓名" :aria-invalid="problem.field==='name'"/></label>
        <label>手机号<input v-model="draft.phone" name="phone" type="tel" inputmode="numeric" required maxlength="11" placeholder="11 位手机号" :aria-invalid="problem.field==='phone'"/></label>
      </div>
      <div class="ab-area">
        <label>省份<select v-model="draft.province" name="province" :aria-invalid="problem.field==='province'" @change="changeProvince"><option value="">选择省份</option><option v-for="p in provinces" :key="p">{{p}}</option></select></label>
        <label>城市<select v-model="draft.city" name="city" :disabled="!cities.length" :aria-invalid="problem.field==='city'" @change="changeCity"><option value="">选择城市</option><option v-for="c in cities" :key="c.city">{{c.city}}</option></select></label>
        <label>区县<select v-model="draft.district" name="district" :disabled="!districts.length" :aria-invalid="problem.field==='district'"><option value="">{{city&&!districts.length?'无需选择':'选择区县'}}</option><option v-for="d in districts" :key="d">{{d}}</option></select></label>
      </div>
      <button v-if="error" class="text-link" type="button" @click="refresh()">地区加载失败，点击重试</button>
      <label>详细地址<textarea v-model="draft.detail" name="detail" required maxlength="60" rows="2" placeholder="填写街道、小区、楼栋和门牌号" :aria-invalid="problem.field==='detail'"/></label>
      <fieldset class="ab-labels"><legend>地址标签 <small>选填</small></legend>
        <label v-for="tag in ['家','学校','公司','其他']" :key="tag"><input type="checkbox" :checked="draft.tag===tag" @change="draft.tag=draft.tag===tag?'':tag"/><span>{{ tag }}</span></label>
      </fieldset>
      <label class="ab-primary"><input v-model="draft.primary" type="checkbox" :disabled="!!item?.primary||!rows.length"/>设为默认地址</label>
      <p class="ab-error" role="alert">{{ problem.message }}</p>
      <div class="modal-actions"><button class="pill outline" type="button" @click="cancel">取消</button>
        <button class="pill solid" :disabled="busy||!area" type="submit">{{ picker?'保存并使用':'保存地址' }}</button></div>
    </form>
  </Sheet>
</template>
