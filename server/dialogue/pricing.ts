// CNY per million tokens. Chat and reasoner use reference estimates in both scenarios.
export const rates={
  "deepseek-flash":{peak:[2,0.04,8],idle:[1,0.02,4]},
  "deepseek-chat":{peak:[2,0.2,3],idle:[2,0.2,3]},
  "deepseek-reasoner":{peak:[4,1,16],idle:[4,1,16]}
} as const;
export type Model=keyof typeof rates;
export function price(model:Model,input:number,cached:number,output:number) {
  const cost=([miss,hit,out]:readonly number[])=>((input-cached)*miss+cached*hit+output*out)/1e6;
  return {peakCny:cost(rates[model].peak),idleCny:cost(rates[model].idle)};
}
