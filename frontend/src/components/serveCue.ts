export const animals=['rooster','cow','goat','donkey','pig'] as const;
export type Animal=typeof animals[number];
export function drawAnimal(last:string|null,random=Math.random){
 const choices=animals.filter(a=>a!==last);
 return choices[Math.floor(random()*choices.length)];
}
export function countdownTick(elapsed:number,ready:boolean){
 if(elapsed<8000)return Math.ceil((8000-elapsed)/1000);
 if(elapsed>20000)return 'expired';
 return ready?'call':'hold';
}
