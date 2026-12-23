import {rate,type Game} from './analytics.ts'
import {performance} from './bpr.ts'

export function overallBar(games:Game[],from='',to=''){
  const history=rate(games.filter(g=>!to||g.day<=to))
  // Keep nonqualifiers in the strength estimates. Apply eligibility before ranking.
  const rows=performance([...history].map(([name,xs])=>({name,xs:xs.filter(x=>x.g.day>=from)})))
    .filter(r=>r.games.length>=20)
  rows.forEach((r,i)=>{r.rank=i&&r.score===rows[i-1].score?rows[i-1].rank:i+1})
  return rows
}
