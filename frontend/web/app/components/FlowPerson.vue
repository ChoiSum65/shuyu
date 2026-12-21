<script setup lang="ts">
import type {PublicReader} from '@shuyu/client-core'
defineProps<{reader:PublicReader}>()
const {user}=useAccount()
</script>
<template><span class="tx-person"><Face :index="reader.avatar" style="--av:33px"/><span>{{reader.name}}{{reader.publicId===user?.publicId?'（我）':''}}</span></span></template>
