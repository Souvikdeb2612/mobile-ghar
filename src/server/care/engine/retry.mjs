// Only explicit, rejected Graph requests qualify. Lost responses and accepted
// requests (even if delivery is pending) are never replayed.
export function retryTime(job,code,now){
 const delay=[15,45,120][job.retries||0]
 if(!delay || job.result!=="failed" || job.id || ![4,17,32,613,130429,131000,131016,131056].includes(code))return null
 return new Date(+now+delay*60000).toISOString()
}
export function canRetry(job,now,phone){
 return job.result==="failed"&&!job.id&&job.phone===phone&&!!retryTime(job,job.code,now)&&Date.parse(job.nextTry)<=+now
}
