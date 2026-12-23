<script setup lang="ts">
import {sampleBoatPoint, type RouteLeg} from '@shuyu/client-core'

// Only this component reads the frame clock. The map, pins and story stay static.
const props=defineProps<{
  legs:readonly RouteLeg[]
  clock:{value:number}
  scale:number
  offset:{x:number,y:number}
}>()
const transform=computed(()=>{
  const point=sampleBoatPoint(props.legs,props.clock.value)!
  const x=point.x*props.scale+props.offset.x
  const y=point.y*props.scale+props.offset.y
  return `translate3d(${x}px,${y}px,0) translate(-50%,-50%)`
})
</script>
<template>
  <div class="map-object hp-boat boat" :style="{transform}">
    <PaperBoat style="display:block"/>
  </div>
</template>
