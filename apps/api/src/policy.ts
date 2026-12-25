import type { ToolCall } from '@nota/contracts'

// Model chooses the actions. Independently restrict writes to explicit requests.
// Do not treat a quoted instruction, an attributed statement or a negation as consent.
export function intents(text: string) {
  const plain = text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/“[^”]*”|「[^」]*」|‘[^’]*’|"[^"]*"/gu, '')
    .replace(
      /[^。！？;\n]*(?:他说|她说|客户说|同事说|老板说|张总说|对方说|转述|原话是|说:)[^。！？;\n]*/gu,
      '',
    )
  const readOnly =
    /只(?:做|需|要|用)?(?:总结|记一下|记录|整理|保存|做摘要|摘要)|仅(?:记录|保存|整理|总结)|不(?:要|用)执行|summary only|just (?:summari[sz]e|record)/u.test(
      plain,
    )
  const negative =
    '(?:别|不要|不用|不必|无需|禁止|不需|取消|不再|不想|不|do not|don.t)'
  const denied = (object: string) =>
    new RegExp(negative + '[^,。;\\n]{0,14}(?:' + object + ')', 'u').test(plain)
  const todo =
    !readOnly &&
    !denied('待办|任务|todo|task') &&
    /(?:建|添加|加|列|记|设|做|存|放|创建|新增|给我|帮我)[^。;\n]{0,120}(?:待办|任务)|^(?:待办|任务)[: ]|(?:add|create|make).*(?:to-?do|task)/u.test(
      plain,
    )
  const reminder =
    !readOnly &&
    !denied('提醒|闹钟|remind') &&
    /提醒我|给我提醒|(?:加|设|建|定|安排|帮我)[^。;\n]{0,60}(?:提醒|闹钟)|(?:^|[,。])\s*提醒[: ]|remind me|set .*reminder/u.test(
      plain,
    )
  const timed =
    /(?:[零〇一二三四五六七八九十两\d]+[点时](?!候)|\d{1,2}:\d{2}|(?:\d+|[一二三四五六七八九十两半]+)(?:个)?(?:分钟|小时|秒钟?)后|\d+\s*(?:am|pm|hours?|minutes?))/u.test(
      plain,
    )
  return { todo, reminder, timed }
}
export function allowed(text: string, call: ToolCall) {
  const intent = intents(text)
  return call.name === 'create_todo'
    ? intent.todo
    : intent.reminder && intent.timed
}
