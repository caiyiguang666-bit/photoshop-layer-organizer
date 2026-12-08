const resourceTypes = [
  ['btn', '按钮／图标按钮', true], ['tab', '页签', true], ['tanchuang', '弹窗'],
  ['title_di', '标题底图'], ['huadong', '滑动底图'], ['frame', '滑动条目底图'],
  ['black', '深色拉伸底图'], ['input', '输入框'], ['jindu', '进度条', true],
  ['gouxuan', '勾选框', true], ['bg', '大背景／插图'], ['icon', '非按钮图标'],
  ['diwen', '底纹／装饰'], ['title', '图片字标题'], ['img', '其他图片']
];

function standardNames(count, fields) {
  const prefix = fields.prefix.trim();
  const code = fields.code.trim();
  const type = resourceTypes.find(item => item[0] === fields.type);
  if (!/^[a-z0-9]+(?:[_-][a-z0-9]+)*$/i.test(prefix)) throw new Error('文件缩写可用字母、数字、下划线或短横线，如 wwmm。');
  if (!type || !['_', '-', '.', ''].includes(fields.separator)) throw new Error('请选择资源类型和分隔符。');
  if (code && !/^[a-z0-9]+(?:[_-][a-z0-9]+)*$/i.test(code)) throw new Error('代号可填写 02、A1 或 huitui，也可以留空。');

  const numeric = code.match(/^(.*?)([0-9]+)$/);
  const start = numeric ? Number(numeric[2]) : 1;
  if (count > 1 && !Number.isSafeInteger(start + count - 1)) throw new Error('起始编号过长，请缩短后重试。');
  const stem = `${prefix}${fields.separator}${type[0]}`;
  return Array.from({ length: count }, (_, index) => {
    const suffix = count === 1 ? code : numeric
      ? `${numeric[1]}${String(start + index).padStart(numeric[2].length, '0')}`
      : `${code}${String(index + 1).padStart(2, '0')}`;
    return `${stem}${suffix && type[2] ? fields.separator : ''}${suffix}`;
  });
}

const validPrefix = /^[a-z0-9]+(?:[_-][a-z0-9]+)*$/i;
const catalog = resourceTypes.slice().sort((a,b)=>a[0]<b[0] ? -1 : 1);

function splitStem(input) {
  const value = input.trim();
  // A complete type such as title_di can contain one of the separators.
  const splits = [];
  for (let i=value.length-1; i>0; i--) {
    if (!'_-.'.includes(value[i]) || !validPrefix.test(value.slice(0,i))) continue;
    splits.push({prefix:value.slice(0,i),separator:value[i],query:value.slice(i+1).toLowerCase()});
  }
  const exact = part => catalog.some(([code])=>code===part.query);
  const partial = part => catalog.some(([code])=>code.startsWith(part.query));
  const complete=splits.find(exact);
  if(complete) return complete;
  if(catalog.some(([code])=>code===value.toLowerCase())) return {prefix:'',separator:'',query:value.toLowerCase()};
  const joined=[];
  for(let i=1;i<value.length;i++){
    if(validPrefix.test(value.slice(0,i)))joined.push({prefix:value.slice(0,i),separator:'',query:value.slice(i).toLowerCase()});
  }
  const completeJoined=joined.find(part=>exact(part) && (!splits.length || part.query.includes('_') && !/[-_.]/.test(part.prefix)));
  if(completeJoined && !splits.some(part=>part.query==='')) return completeJoined;
  const explicit=splits.filter(partial).sort((a,b)=>b.query.length-a.query.length)[0];
  if(explicit || splits.length) return explicit || splits[0];
  if(catalog.some(([code])=>code.startsWith(value.toLowerCase()))) return {prefix:'',separator:'',query:value.toLowerCase()};
  const partialJoined=joined.find(partial);
  if(partialJoined)return partialJoined;
  return {prefix:'',separator:'',query:value.toLowerCase()};
}

function suggestions(input, all=false) {
  const part=splitStem(input);
  const bareFile=all && !part.prefix && validPrefix.test(input.trim()) &&
    !catalog.some(([code])=>code.startsWith(part.query));
  const prefix=bareFile ? input.trim() : part.prefix;
  const separator=bareFile ? '-' : part.separator;
  const options=catalog.filter(([code])=>all || code.startsWith(part.query));
  const exact=options.findIndex(([code])=>code===part.query);
  if (exact>0) options.unshift(options.splice(exact,1)[0]);
  return options.map(([type,label])=>({prefix,separator,type,label,stem:prefix+separator+type}));
}

function batchNames(count, fields) {
  const code = fields.code.trim();
  if (!/^\d+$/.test(code) || !Number.isSafeInteger(Number(code) + count - 1)) {
    throw Error('请输入有效的起始序号。');
  }
  let template = fields.template.trim();
  if (fields.mode === 'standard') {
    const prefix = fields.prefix.trim();
    if (!validPrefix.test(prefix)) throw Error('请填写文件前缀，如 ui。');
    if (!resourceTypes.some(([id]) => id === fields.type) || !['_', '-', '.', ''].includes(fields.separator)) {
      throw Error('请选择资源类型和分隔符。');
    }
    template = [prefix, fields.type, '{序号}'].join(fields.separator);
  }
  if (!template) throw Error('请输入命名模板。');
  return Array.from({length: count}, (_, i) =>
    template.split('{序号}').join(String(Number(code) + i).padStart(code.length, '0')));
}
module.exports = {standardNames, suggestions, batchNames, resourceTypes};
