import sys
src, dst = sys.argv[1], sys.argv[2]
s = open(src, encoding='utf-8').read()

POSIX = ("var __pp=(()=>{var norm=(parts,up)=>{var u=0;for(var i=parts.length-1;i>=0;i--){var l=parts[i];if(l=='.'){parts.splice(i,1)}else if(l=='..'){parts.splice(i,1);u++}else if(u){parts.splice(i,1);u--}}if(up)for(;u;u--)parts.unshift('..');return parts};"
 "var isAbsolute=p=>p.charAt(0)==='/';"
 "var normalize=p=>{var abs=isAbsolute(p),trail=p.slice(-1)==='/';p=norm(p.split('/').filter(x=>!!x),!abs).join('/');if(!p&&!abs)p='.';if(p&&trail)p+='/';return(abs?'/':'')+p};"
 "var dirname=p=>{if(!p)return'.';var r=p.replace(/\\/+$/,'');if(!r)return'/';var i=r.lastIndexOf('/');if(i<0)return'.';if(i===0)return'/';return r.slice(0,i).replace(/\\/+$/,'')||'/'};"
 "var basename=p=>{if(p==='/')return'';p=p.replace(/\\/+$/,'');var i=p.lastIndexOf('/');return i<0?p:p.slice(i+1)};"
 "var join=(...a)=>normalize(a.filter(x=>x!=='').join('/')||'.');"
 "var resolve=(...a)=>{var r='',abs=false;for(var i=a.length-1;i>=0&&!abs;i--){var q=a[i];if(typeof q!='string'||!q)continue;r=q+'/'+r;abs=isAbsolute(q)}r=norm(r.split('/').filter(x=>!!x),!abs).join('/');return((abs?'/':'')+r)||'.'};"
 "var relative=(f,t)=>{f=resolve(f).slice(1);t=resolve(t).slice(1);var tr=a=>{var s=0;for(;s<a.length&&a[s]==='';s++);var e=a.length-1;for(;e>=0&&a[e]==='';e--);return s>e?[]:a.slice(s,e+1)};var fp=tr(f.split('/')),tp=tr(t.split('/'));var n=Math.min(fp.length,tp.length),k=n;for(var i=0;i<n;i++)if(fp[i]!==tp[i]){k=i;break}var out=[];for(var i=k;i<fp.length;i++)out.push('..');return out.concat(tp.slice(k)).join('/')};"
 "var o={isAbsolute,normalize,dirname,basename,join};o.posix={resolve,relative};return o})();")

reps = [
 ('var nodePath=require("path");', 'var nodePath=ENVIRONMENT_IS_NODE?require("path"):' + POSIX[:-1].replace('var __pp=','') + ';'),
 ('var Module=(()=>{', 'var createSherpaModule=(()=>{'),
 ('if(!ENVIRONMENT_IS_NODE){throw new Error("NODERAWFS is currently only supported on Node.js environment.")}', ''),
 ('for(var _key in NODERAWFS){FS[_key]=_wrapNodeError(NODERAWFS[_key])}', 'if(ENVIRONMENT_IS_NODE){for(var _key in NODERAWFS){FS[_key]=_wrapNodeError(NODERAWFS[_key])}}'),
]
for a, b in reps:
    n = s.count(a)
    assert n == 1, (a[:60], n)
    s = s.replace(a, b)
s = s.replace('module.exports=Module;module.exports.default=Module', 'module.exports=createSherpaModule;module.exports.default=createSherpaModule')
s = s.replace('define([],()=>Module)', 'define([],()=>createSherpaModule)')
hdr = ('// sherpa-onnx v1.13.7 (Apache-2.0, https://github.com/k2-fsa/sherpa-onnx), from the npm package sherpa-onnx@1.13.7,\n'
       '// file sherpa-onnx-wasm-nodejs.js. Changed for a browser worker: the Node-only raw file system (NODERAWFS)\n'
       '// is switched off outside Node, so files live in memory (MEMFS); the factory is named createSherpaModule.\n')
open(dst, 'w', encoding='utf-8').write(hdr + s)
print('ok', len(s))
