<script setup lang="ts">
import { BOOK_CATEGORIES, libraryShortcuts } from '@shuyu/client-core'

const props = defineProps<{ value: string }>()
defineEmits<{ select: [category: string] }>()
const expanded = ref(false)
const mobile = ref(false)
const more = ref<HTMLButtonElement>()
const list = ref<HTMLElement>()
const choices = computed(() => expanded.value
  ? BOOK_CATEGORIES
  : libraryShortcuts(props.value, mobile.value ? 3 : 6))

function collapse() {
  if (!expanded.value) return
  expanded.value = false
  more.value?.focus({ preventScroll: true })
}

async function toggle(event: MouseEvent) {
  if (expanded.value) return collapse()
  expanded.value = true
  if (event.detail !== 0) return
  await nextTick()
  const buttons = list.value?.querySelectorAll('button')
  const firstNew = mobile.value ? 3 : 6
  const selected = Array.from(buttons ?? []).findIndex(button => button.getAttribute('aria-pressed') === 'true')
  buttons?.[Math.max(selected, firstNew)]?.focus()
}

onMounted(() => {
  const media = window.matchMedia('(max-width: 740px)')
  const sync = () => { mobile.value = media.matches }
  sync()
  media.addEventListener('change', sync)
  onBeforeUnmount(() => media.removeEventListener('change', sync))
})
</script>

<template>
  <div class="library-cats" :class="{ expanded }" role="group" aria-label="图书分类" @keydown.esc="collapse">
    <button class="cat-all" :aria-pressed="!value" @click="$emit('select', '')"><span>全部</span></button>
    <div id="library-options" ref="list" class="cat-list">
      <button v-for="name in choices" :key="name" :aria-pressed="value === name" @click="$emit('select', name)">
        <span>{{ name }}</span>
      </button>
    </div>
    <button ref="more" class="cat-more" aria-controls="library-options" :aria-expanded="expanded"
      :aria-label="expanded ? '收起分类' : '更多分类'" @click="toggle">
      {{ expanded ? '收起' : '更多' }}<Glyph name="down" :size="15"/>
    </button>
  </div>
</template>

<style scoped>
.library-cats {
  display:grid;
  grid-template-columns:58px minmax(0,1fr) 76px;
  gap:0;
  align-items:start;
  width:100%;
  max-width:710px;
  min-width:0;
  overflow:visible;
  color:#394b44;
}
.cat-list {display:grid;grid-template-columns:repeat(6,minmax(0,1fr));row-gap:1px}
.library-cats button {
  min-width:0;
  height:44px;
  padding:0;
  font-size:15px;
  border-radius:22px;
  color:inherit;
  background:none;
  white-space:nowrap;
}
.library-cats button span {
  display:flex;
  align-items:center;
  justify-content:center;
  padding:0 12px;
  height:34px;
  border-radius:20px;
}
.library-cats button[aria-pressed=true] span {background:var(--pine);color:white;font-weight:600}
.library-cats .cat-more {gap:5px;color:var(--pine)}
.expanded .cat-more svg {transform:rotate(180deg)}
@media(hover:hover) {
  .library-cats button[aria-pressed=false]:hover span {background:#eef3ef}
  .library-cats .cat-more:hover {color:var(--deep)}
}
@media(max-width:1150px) {
  .library-cats button {font-size:14px}
  .library-cats button span {padding-inline:9px}
}
@media(max-width:1080px) {
  .library-cats {max-width:none}
}
@media(max-width:740px) {
  .library-cats {grid-template-columns:52px minmax(0,1fr) 68px}
  .cat-list {grid-template-columns:1fr 1fr 1.5fr}
  .cat-more {grid-column:3;grid-row:1}
  .expanded .cat-list {grid-column:1/-1;grid-row:2;grid-template-columns:repeat(4,minmax(0,1fr))}
  .library-cats.expanded {padding-bottom:12px;border-bottom:1px solid var(--line)}
  .library-cats:not(.expanded) .cat-list button:nth-child(n+4) {display:none}
}
@media(max-width:355px) {
  .library-cats {grid-template-columns:44px minmax(0,1fr) 60px}
  .library-cats button span {padding-inline:6px}
}
</style>
