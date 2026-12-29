import type {start,parseScene} from './sync'
export function mount(state:ReturnType<typeof parseScene>,doc:Awaited<ReturnType<typeof start>>|null,parse:typeof parseScene):unknown
