<script setup lang="ts">
import type {Mine} from '@shuyu/client-core'
const {panel,api}=useAccount()
const balance=ref<number>(),failed=ref(false)
async function credits(){
  balance.value=undefined
  failed.value=false
  try{balance.value=(await api<Mine>('me')).credits}
  catch{failed.value=true}
}
watch(panel,value=>{if(value==='credit')void credits();else balance.value=undefined})
const titles:Record<string,string>={guide:'漂流指南',forgot:'忘记密码？',terms:'用户协议',privacy:'隐私政策',credit:'珍藏资格'}
const credit='只有你亲自传出自己上架的漂流书，并由另一位读者手动或自动签收，才会获得 1 次珍藏资格。借阅、归还和转传别人放出的书都不增加次数。'
</script>
<template>
<Sheet v-if="panel" :key="panel" :title="titles[panel]||''" class="au-policy" @close="panel=''">
  <div class="policy" tabindex="0">
    <template v-if="panel==='guide'">
      <h3><Glyph name="boat"/>放一本书</h3><p>选一本愿意分享的书。选择「漂流」，让它在读者之间继续旅行。选择「借阅」，读完后会回到你手中。</p>
      <h3><Glyph name="heart"/>排队想读</h3><p>先放出一本书，再申请想读。排队和在手的书共用两个名额。只有你主动下架或珍藏最后一本在架书才会触发 7 天宽限期，其他读者的操作不会影响你。</p>
      <h3><Glyph name="bookmark"/>收藏与珍藏</h3><p>收藏是方便再找的书签，不占名额。珍藏会让一本在手的漂流书结束旅程，消耗 1 次资格。{{ credit }}</p>
      <h3><Glyph name="book"/>接过书，再传出去</h3><p>收到邀请后请在 48 小时内回应。核对收件地址，与对方约好邮寄或面交，邮费由双方协商。拿到书后确认收到，读完继续传递或归还原主。</p>
    </template>
    <template v-else-if="panel==='credit'">
      <button v-if="failed" class="text-link" @click="credits">余额加载失败，重试</button>
      <h3 v-else>{{balance===undefined?'正在查询余额…':'当前可用 '+balance+' 次'}}</h3>
      <p v-if="balance!==undefined&&balance<0">{{blockMessage('NEGATIVE')}}已有排位不会立即清退，已接受的交接可继续。回到 0 只解除负数限制，不恢复已清退的排位。</p>
      <h3>怎样获得资格？</h3><p>新账号从 0 开始。{{credit}}每笔交接只计一次。发出邀请、接受或寄出时还不会到账，后续读者下架或珍藏不追回。</p>
      <h3>什么时候会用掉？</h3><p>珍藏一本符合条件的在手漂流书会用掉 1 次。主动下架他人放出的漂流书也扣 1 次，最低为 −1。下架自己的书或抹除痕迹不扣，重新开放不返还。资格永久有效，不可转赠，注销后作废。</p>
      <h3>收藏也要资格吗？</h3><p>收藏只添加书签，借阅书也可收藏，不影响名额、排位或流转状态。珍藏则会留下手中的漂流书，结束这段旅程。</p>
    </template>
    <template v-else-if="panel==='forgot'"><h3>暂不支持自助找回</h3><p>请检查注册邮箱、输入法和密码大小写，也可以在浏览器的密码管理器里查找已保存的密码。</p><p>你仍可以先以访客身份浏览书库和公开旅程。</p></template>
    <template v-else-if="panel==='terms'">
      <p>书屿体验版 · 用户协议</p><h3>账号与参与</h3><p>访客可以浏览书库和公开内容。请使用自己的邮箱注册，妥善保管密码，公开资料和留言中请勿留下联系方式。</p>
      <h3>分享与排队</h3><p>请只发布有权分享、书况描述真实的纸质书。放出第一本书后可申请想读，排队和持有合计最多两本。请按约定爱护、传递或归还图书。</p>
      <h3>交接与责任</h3><p>邀请需在 48 小时内回应，接受前核对真实收件信息。请按约在 5 天内寄出或面交，邮费由双方协商。收到后及时确认，寄出满 15 天系统将自动确认。漂流书可继续传递，借阅书读完须归还原主。</p>
      <p>收件资料仅供本次交接使用。请勿复制、另作他用或公开他人信息。</p>
    </template>
    <template v-else>
      <p>书屿体验版 · 隐私政策</p><h3>公开信息</h3><p>头像、昵称、个人简介、公开阅读足迹、排队信息、城市和留言可被访客看到。修改资料后，历史足迹会显示新昵称和头像。</p>
      <h3>账号和地址</h3><p>邮箱用于登录，密码以加盐哈希保存。会话 Cookie 用于识别登录状态。地址簿的姓名、电话和详细地址只供本人管理，不在公开主页展示。</p>
      <h3>交接中的可见范围</h3><p>接受邀请时保存当次地址副本，仅交接双方可查看相关收件信息和运单。确认收到后隐藏收件信息，后台保留交接记录。修改或删除地址簿不会更改已确认的副本。</p>
      <p>借阅人收到书后可查看还书地址，直至原主收回。还书地址每次修改都需要重新确认。请仅在必要时使用这些资料。</p>
    </template>
  </div>
  <div class="modal-actions"><button class="pill solid" @click="panel=''">知道了</button></div>
</Sheet>
</template>
