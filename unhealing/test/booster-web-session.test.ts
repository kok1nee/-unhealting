import test from 'node:test';
import assert from 'node:assert/strict';
import { issueBoosterWebGrant, readBoosterWebGrant, consumeBoosterWebGrant } from '../src/services/booster-web-session.js';

test('private booster links expire, replace older links and are consumed after submission',()=>{
  const previous=process.env.DASHBOARD_URL;
  process.env.DASHBOARD_URL='https://booster.example.com';
  const identity={requestId:'req-test',guildId:'guild',userId:'member',channelId:'ticket',revision:3};
  try{
    const first=new URL(issueBoosterWebGrant(identity,1000)!);
    assert.equal(first.pathname,'/booster-web');assert.equal(first.search,'');
    const a=first.hash.slice(1);assert.equal(readBoosterWebGrant(a,2000)?.userId,'member');
    assert.equal(readBoosterWebGrant(a,901000),null);
    const b=new URL(issueBoosterWebGrant(identity,2000)!).hash.slice(1);
    const c=new URL(issueBoosterWebGrant(identity,3000)!).hash.slice(1);
    assert.equal(readBoosterWebGrant(b,4000),null);assert.equal(readBoosterWebGrant(c,4000)?.revision,3);
    consumeBoosterWebGrant(c);assert.equal(readBoosterWebGrant(c,4000),null);
    assert.equal(readBoosterWebGrant('invalid',4000),null);
    process.env.DASHBOARD_URL='http://insecure.example.com';assert.equal(issueBoosterWebGrant(identity),null);
  }finally{if(previous===undefined)delete process.env.DASHBOARD_URL;else process.env.DASHBOARD_URL=previous;}
});
