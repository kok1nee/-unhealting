import test from 'node:test';
import assert from 'node:assert/strict';
import { makeCode,codeDigest,boostQuantity,roleName,roleColor,colorHex,isUnicodeIcon,imageKind,MAX_IMAGE_BYTES } from '../src/services/booster-core.js';

test('reward codes are random, normalized and hashed',()=>{
 const code=makeCode();assert.match(code,/^UNH(?:-[A-F0-9]{4}){6}$/);
 assert.equal(codeDigest(code),codeDigest(code.toLowerCase().replace(/-/g,' ')));
 assert.match(codeDigest(code)!,/^[a-f0-9]{64}$/);assert.notEqual(makeCode(),code);assert.equal(codeDigest('fake'),null);
});
test('only valid explicit system quantities are used',()=>{
 for(const raw of ['', '0','-1','101','text','2.5'])assert.equal(boostQuantity(raw),1);
 assert.equal(boostQuantity('3'),3);
});
test('role name and color validation',()=>{
 assert.equal(roleName(' Unholy '),'Unholy');assert.equal(roleName('Administrator'),null);assert.equal(roleName('@everyone'),null);assert.equal(roleName('test\u0000'),null);
 assert.equal(roleColor('#a855f7'),0xa855f7);assert.equal(colorHex(0xa855f7),'#A855F7');assert.equal(roleColor('black'),0);assert.equal(roleColor('purple'),0x9b59b6);assert.equal(roleColor('oops'),null);
});
test('icons accept single grapheme emoji and bounded known image signatures',()=>{
 assert.equal(isUnicodeIcon('🦇'),true);assert.equal(isUnicodeIcon('👨‍👩‍👧‍👦'),true);assert.equal(isUnicodeIcon('🦇🦇'),false);assert.equal(isUnicodeIcon('word'),false);
 const png=Buffer.from([137,80,78,71,13,10,26,10,0,0,0,0]);assert.equal(imageKind(png),'png');assert.equal(imageKind(Buffer.alloc(MAX_IMAGE_BYTES+1)),null);assert.equal(imageKind(Buffer.from('not an image')),null);
});
