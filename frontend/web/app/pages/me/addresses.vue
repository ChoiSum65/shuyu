<script setup lang="ts">

const {user,epoch}=useAccount()
</script>
<template><div><MyAddresses v-if="user" :key="epoch"/></div></template>
