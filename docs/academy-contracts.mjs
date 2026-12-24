export function registerAcademy(bind){
// PAP-3002. Staff self-service and Center-scoped BO feedback, Staging only.
const trainingSelf=bind('workforce','academy','9b35a67fd7c6862c23d9132829daf6445bd30072','TOS + active Center membership + workforce.training.view_self');
trainingSelf('training/academy',['centerId!','code'],'PTS module summaries or saved step and current exam, no keys');
trainingSelf('training/academy',['centerId!','code!','version!','action!','rev','choice','index','examId','slideId','text','Idempotency-Key!'],'Saved learning state or feedback receipt','TOS + active Center membership + workforce.training.view_self + workforce.training.progress_self','POST');
bind('workforce','workforce-training-transport','3351d0194f9b1655543f5d9924f6e84b221deab2','BO + workforce.training.view at Center')('academy/feedback',['centerId!','offset'],'Feedback page without staff identity for BO export to PTS');
}
