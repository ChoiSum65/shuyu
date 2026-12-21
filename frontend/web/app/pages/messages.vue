<script setup lang="ts">

const {user,epoch}=useAccount()
</script>
<template><div><MyMessages v-if="user" :key="epoch"/></div></template>
