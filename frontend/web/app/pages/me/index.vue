<script setup lang="ts">

const {user,epoch}=useAccount()
</script>
<template><div><MyProfile v-if="user" :key="epoch"/></div></template>
