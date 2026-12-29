// Minimal UE5 package fields consumed by UCG's offline reader.
// Synthetic parser input, not an asset intended for loading in Unreal Editor.
export function blueprintFixture() {
  const words = (...values) => {
    const b = Buffer.alloc(values.length * 4);
    values.forEach((n,i) => b.writeUInt32LE(n >>> 0, i*4));
    return b;
  };
  const names = ['None','Class','/Script/BlueprintGraph','K2Node_CallFunction',
    'FunctionReference','StructProperty','MemberReference','MemberName','NameProperty','SimulateMovement'];
  const table = Buffer.concat(names.flatMap(s => [words(s.length + 1), Buffer.from(s + '\0'), words(0)]));
  const imports = Buffer.concat([
    words(0,0,0,0,0,2,0,0,0,0), // BlueprintGraph package
    words(0,0,1,0,-1,3,0,0,0,0) // K2Node_CallFunction class
  ]);
  const zero = Buffer.alloc(1);
  const member = Buffer.concat([words(7,0,8,0,0,8), zero, words(9,0,0,0)]);
  const script = Buffer.concat([zero, words(4,0,5,0,1,6,0,0,member.length), zero, member, words(0,0)]);
  const nameOffset = 84;
  const importOffset = nameOffset + table.length;
  const exportOffset = importOffset + imports.length;
  const size = exportOffset + 112;
  const header = words(0x9e2a83c1,-8,0,522,1012,0,0,size,0,0,names.length,nameOffset,
                       0,0,0,0,0,1,exportOffset,2,importOffset);
  const node = Buffer.concat([words(-2,0,0,0,3,1,0,script.length,0,size,0),
    Buffer.alloc(52), words(0,0,script.length,0)]);
  return Buffer.concat([header,table,imports,node,script]);
}
