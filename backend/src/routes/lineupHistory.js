// Scheduled previews use the latest finalized sessions. Once a session starts,
// its skill baseline excludes sessions finalized after that start. Current-session
// games still feed the rotation separately, including uncounted games.
function lineupHistoryScope(lineupFor) {
  if (lineupFor === undefined) return {join:'',filter:'',params:[]};
  if (lineupFor === null) return {join:'',filter:"AND g.status='completed'",params:[]};
  return {
    join:'JOIN games target ON target.gid=$2',
    filter:`AND g.status='completed' AND g.gid<>target.gid
      AND (target.status='scheduled' OR COALESCE(g.endedat,g.gametime)<=COALESCE(target.startedat,target.gametime))`,
    params:[lineupFor]
  };
}
module.exports={lineupHistoryScope};
