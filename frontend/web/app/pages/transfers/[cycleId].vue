<script setup lang="ts">
definePageMeta({key:r=>r.path})
const {user,epoch}=useAccount()
const route=useRoute()
const id=String(route.params.cycleId)
const no=String(route.query.book||'')
</script>
<template><main class="container"><TransferAddress v-if="user" :key="epoch" :no="/^B\d{8}$/.test(no)?no:''" :cycle="id"/></main></template>
