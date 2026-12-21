<script setup lang="ts">
definePageMeta({key:r=>r.path})
const {user,epoch}=useAccount()
</script>
<template><div><MyShelf v-if="user" :key="epoch"/></div></template>
