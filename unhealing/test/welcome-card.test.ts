import { test } from 'node:test';
import assert from 'node:assert/strict';
import { welcomeText, isWelcomeMedia, isDiscordAvatar, parseWelcomeMedia, clipText } from '../src/services/welcome-core.js';

test('welcome template supports all per-member variables',()=>{
  assert.equal(welcomeText('Welcome {user} (@{username}) to {server}, #{count}',{user:'Jo',username:'jordy',server:'UNHEALING',count:248}),'Welcome Jo (@jordy) to UNHEALING, #248');
});
test('custom direct media is restricted to safe public CDN paths',()=>{
  for(const u of ['https://media.tenor.com/Abcd/animation.gif','https://media2.giphy.com/media/abc/giphy.gif','https://cdn.discordapp.com/attachments/123/456/file.gif?ex=123&hm=abc'])assert.ok(isWelcomeMedia(u),u);
  for(const u of ['http://media.tenor.com/abc/animation.gif','https://127.0.0.1/a.gif','https://media.tenor.com.evil.test/abc/animation.gif','https://media.tenor.com@evil.test/a.gif','https://media.tenor.com:1234/abc/animation.gif','https://cdn.discordapp.com/api/v10','https://tenor.com/view/animation','https://media.tenor.com/a/b.gif#hidden','https://media.tenor.com/a/b.gif\n'])assert.equal(isWelcomeMedia(u),false,u);
  assert.equal(parseWelcomeMedia('none'),null);assert.equal(parseWelcomeMedia('https://media.tenor.com/Abcd/animation.gif'),'https://media.tenor.com/Abcd/animation.gif');assert.throws(()=>parseWelcomeMedia('http://localhost/a.gif'));
});
test('only Discord avatar CDN routes can supply avatars',()=>{
  assert.ok(isDiscordAvatar('https://cdn.discordapp.com/avatars/123/a.png?size=128'));
  assert.ok(isDiscordAvatar('https://cdn.discordapp.com/guilds/123/users/456/avatars/a.png?size=128'));
  assert.ok(isDiscordAvatar('https://cdn.discordapp.com/embed/avatars/0.png'));
  assert.equal(isDiscordAvatar('https://cdn.discordapp.com.evil.test/avatars/123/a.png'),false);
});
test('text clipping never splits a surrogate pair',()=>{
  assert.equal(clipText('abc',3),'abc');assert.equal(clipText('ab😀z',4),'ab…');assert.equal(clipText('abcdef',5),'abcd…');
});
