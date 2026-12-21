import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: '.',
  outputDir:'../../test-results',
  workers: 1,
  retries: 0,
  timeout:30000,
  use:{
    baseURL:'http://127.0.0.1:3000',
    channel:process.env.PW_CHANNEL || 'chrome',
    headless:true,
    reducedMotion:'no-preference',
    viewport:{width:1440,height:900}
  }
})
