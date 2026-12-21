<script setup lang="ts">

const {user,epoch}=useAccount()
</script>
<template><div><PublishEntry v-if="user" :key="epoch"/></div></template>
