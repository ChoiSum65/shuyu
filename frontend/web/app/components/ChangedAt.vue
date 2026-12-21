<script setup lang="ts">
import {chinaTime,updateTime} from '@shuyu/client-core'
defineProps<{at:string}>()
const now=useState('serverTime',()=>Date.now())
let timer:ReturnType<typeof setInterval>
onMounted(()=>{now.value=Date.now();timer=setInterval(()=>now.value=Date.now(),60000)})
onBeforeUnmount(()=>clearInterval(timer))
</script>
<template><time :datetime="at" :title="chinaTime(at)">{{updateTime(at,now)}}</time></template>
