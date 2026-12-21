<script setup lang="ts">
definePageMeta({key:r=>r.path})
const {user,epoch}=useAccount()
const no=String(useRoute().params.bookNo)
</script>
<template><main class="container"><TransferAddress v-if="user" :key="epoch" :no="no"/></main></template>
