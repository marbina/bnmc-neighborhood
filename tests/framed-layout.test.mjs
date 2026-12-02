import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

test('embedded on bnmc.org, wide screens get a full-screen map with only the list scrolling',async()=>{
 const css=await readFile(new URL('../public/mobile.css',import.meta.url),'utf8');
 const block=css.slice(css.indexOf('@media (min-width:701px)'));
 assert.ok(block.length>100,'framed desktop block present');
 assert.match(block,/html\.framed,html\.framed body\{height:100%;overflow:hidden\}/,'page inside the frame does not scroll');
 assert.match(block,/html\.framed \.list-panel\{[^}]*overflow:auto/,'listings column scrolls on its own');
 assert.match(block,/html\.framed \.assistant\{top:12px;bottom:12px/,'chat opens full height inside the window');
 const wp=await readFile(new URL('../wordpress/around-bnmc-block.html',import.meta.url),'utf8');
 assert.match(wp,/function fitFrame/);assert.match(wp,/Join the Newsletter/);assert.match(wp,/allow="geolocation"/);
 assert.ok(!/service_role|sb_secret|eyJ/.test(wp),'no keys in the WordPress block');
});
