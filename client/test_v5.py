"""Natural language, user-selected context, authorizations and direct handoff tests."""
import json
from pathlib import Path
import secrets
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

import references
import harness_direct
import relay_mcp
from personal import Personal
from relay import Board
from streams import Stopped


def make_task():
    def item(i):
        return {'by':'小林' if i%2 else '阿乔','body':f'记录 {i} '+('图书' if i%3 else '排班'),
                'time':'2026-01-01T10:00:00+00:00','kind':'待核实' if i%2 else '已确认'}
    return dict(id='abc',title='书架',category='Misc',status='进行中',owners=['小林'],
                notes=[item(i) for i in range(1,26)],events=[item(1),item(2)],desc='登记归还图书')


class ReferenceTests(unittest.TestCase):
    def setUp(self):
        self.t=make_task()

    def packet(self,question,**opts):
        return references.packet(self.t,question,{'notes':True,**opts},[])

    def test_reference_holes(self):
        for i,n in enumerate(self.t['notes'],1):n['seq']=i
        del self.t['notes'][1]
        with self.assertRaises(ValueError):self.packet('引用 @笔记#2')
        self.assertIn('记录 3 ',self.packet('引用 @笔记#3')['共享笔记'][0]['记录'])
        self.assertEqual(references.search(self.t['notes'])['截至编号'],25)

    def test_plain_natural_question(self):
        q='只看小林最近三条笔记，还有哪些信息没核实？'
        data=self.packet(q)
        self.assertEqual(data['整理要求'],q)
        self.assertEqual([n['编号'] for n in data['共享笔记']],[21,23,25])
        self.assertNotIn('题面',data)

    def test_filter_author_kind_and_keyword(self):
        data=self.packet('根据 @队友[小林] 只看待核实，包含“排班”的情况如何？')
        self.assertEqual([r['编号'] for r in data['共享笔记']],[3,9,15,21])
        self.assertEqual(self.packet('根据 @队友阿乔 的 @关键词[不存在] 汇总')['共享笔记'],[])
        self.assertIn('命中 0 条',self.packet('查询 @关键词[不存在]')['筛选说明'])

    def test_exact_pins_and_bounds(self):
        self.t['notes'][0]['body']='书'*4000
        data=self.packet('核对 @笔记#1 和 @笔记#22 @笔记#1',notes=False)
        self.assertEqual([n['编号'] for n in data['共享笔记']],[1,22])
        self.assertEqual(len(data['共享笔记'][0]['记录']),4000)
        for invalid in ('@笔记#26','@笔记#0','@队友无此账号','@附件','最近0条','最近20条',
                        '@笔记#1 @笔记#2 @笔记#3 @笔记#4 @笔记#5 @笔记#6'):
            with self.subTest(invalid=invalid),self.assertRaises(ValueError):
                self.packet(invalid)

    def test_excerpt_includes_hit(self):
        self.t['notes'][1]['body']='纸'*3000+'关键内容'
        row=self.packet('找 @关键词[关键内容]')['共享笔记'][0]
        self.assertIn('范围',row)
        self.assertIn('关键内容',row['记录'])
        self.assertEqual(len(row['记录']),1200)

    def test_sources_and_exclusions(self):
        p=self.packet('看看 @题面 与 @进度')
        self.assertEqual(p['题面'],self.t['desc'])
        self.assertEqual(p['共享笔记'],[])
        self.assertEqual(len(p['活动记录']),2)
        self.assertEqual(self.packet('不带共享笔记')['共享笔记'],[])
        self.assertEqual(self.packet('整理',notes=False)['共享笔记'],[])
        self.assertEqual(len(self.packet('请整理 @共享笔记',notes=False)['共享笔记']),8)
        self.assertNotIn('活动记录',self.packet('只看最新三条笔记'))
        self.assertNotIn('活动记录',self.packet('不带活动记录'))
        self.assertTrue(all(n['标记']=='待核实' for n in self.packet('小林最近的待核实笔记')['共享笔记']))
        self.assertEqual(len(set(n['标记'] for n in self.packet('比较已确认和待核实的笔记')['共享笔记'])),2)

    def test_paging_after_concurrent_append(self):
        rows=self.t['notes']
        first=references.search(rows,limit=5)
        rows.append(rows[0])
        second=references.search(rows,limit=5,page=2,before=first['截至编号'])
        self.assertEqual([r['编号'] for r in second['记录']],[16,17,18,19,20])
        last=references.search(rows,page=99)
        self.assertEqual(last['记录'],[])
        self.assertFalse(last['还有更早记录'])

    def test_mcp_schema_and_bad_arguments(self):
        def request(name,args):
            return relay_mcp.rpc({'id':9,'jsonrpc':'2.0','method':'tools/call','params':
                    {'name':name,'arguments':args}},lambda m,a:{'ok':True})
        self.assertEqual(len(relay_mcp.TOOLS),8)
        for args in ({},{'author':'小林'},{'keyword':'图书','kind':'笔记','page':1,'limit':8,'before':0}):
            self.assertFalse(request('relay_notes',args)['result']['isError'])
        for args in ({'page':True},{'page':0},{'limit':11},{'tid':'other'},{'author':''},{'kind':'123'}):
            self.assertIn('error',request('relay_notes',args))
        self.assertIn('error',request('relay_reply',{'text':'123'}))
        self.assertIn('error',request('relay_progress',{'id':'other'}))


class DeskTests(unittest.TestCase):
    def setUp(self):
        temp=tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root=Path(temp.name)
        board=Board(root/'test.sqlite3')
        auth=board.dispatch(dict(op='bootstrap',name='小林',password=secrets.token_urlsafe(15),
                                code=board.access.bootstrap))
        self.api=lambda op,**fields:board.dispatch(dict(op=op,**fields),auth['token'])
        self.api('newContest',name='资料核对')
        def create(name):
            return self.api('create',title=name,desc=name+'正文',points='1',category='Misc')['tasks'][0]['id']
        self.first=create('甲')
        self.second=create('乙')
        self.api('note',id=self.first,kind='已确认',body='三本书')
        self.api('note',id=self.second,kind='待核实',body='其他题资料')
        with patch('personal.session_path',return_value=root/'pair.json'):
            self.p=Personal(board,1111,auth['token'],auth['user']['uid'])
        self.addCleanup(self.p.close)
        self.p.paths['deepseek']=['mock']

    def desk(self,action,**fields):
        return self.p.desk(dict({'client':'deepseek','tid':self.first,'action':action},**fields))

    def tool(self,name,**args):
        return self.p.bridge(dict(client='deepseek',method='relay_'+name,args=args),self.p.access['deepseek'])

    def share(self,*items,mode='picked',**fields):
        req=dict(mode=mode,items=list(items),version=self.api('task',id=self.first)['version'],
                 expectedGrant=self.p.grant_ids.get('deepseek',''))
        req.update(fields)
        return self.desk('share',**req)['clients']['deepseek']

    def test_picked_only_retains_number_and_no_side_effects(self):
        self.api('note',id=self.first,kind='待核实',body='待归还')
        with patch('subprocess.Popen') as run:
            state=self.share('n2')
            run.assert_not_called()
        self.assertFalse(state['seen'] or state['pending'] or state['messages'])
        self.assertEqual(state['scope']['items'],['n2'])
        self.assertEqual(self.tool('notes',keyword='三本书')['命中'],0)
        self.assertEqual([n['编号'] for n in self.tool('notes')['共享笔记']],[2])
        self.assertEqual(self.tool('notes',before=1)['命中'],0)
        data=self.tool('context')
        self.assertEqual(data['共享笔记'][0]['记录'],'待归还')
        self.assertFalse({'负责人','题面','活动记录','附件清单'}&data.keys())
        self.assertNotIn('其他题',json.dumps(data,ensure_ascii=False))
        for name in ['statement','activity','progress','question']:
            with self.assertRaises(ValueError):self.tool(name)
        with self.assertRaises(ValueError):self.tool('draft',text='草稿')
        with self.assertRaises(ValueError):self.tool('reply',request_id='1',text='内容')
        with self.assertRaises(ValueError):self.tool('context',tid=self.second)
        with self.assertRaises(ValueError):self.desk('preview',route='mcp',body='资料')
        self.assertFalse(self.p.inbox or self.p.running or self.p.previews)

    def test_deleted_note_cannot_be_read_from_selection(self):
        self.share('n1')
        t=self.api('task',id=self.first)
        self.api('deleteNote',id=self.first,version=t['version'],seq=1)
        with self.assertRaises(ValueError):self.tool('context')
        self.api('note',id=self.first,kind='笔记',body='追加')
        self.share('n2')
        self.assertEqual(self.tool('context')['共享笔记'][0]['编号'],2)

    def test_preserves_picked_data_but_live_notes_reflect_new_entries(self):
        self.share('n1')
        self.api('note',id=self.first,kind='笔记',body='四本书')
        self.assertEqual(len(self.tool('context')['共享笔记']),1)
        self.assertEqual(self.tool('notes')['命中'],1)
        self.share(mode='notes')
        self.api('note',id=self.first,kind='待核实',body='五本书')
        self.assertEqual(self.tool('context')['共享笔记'][-1]['记录'],'五本书')
        self.assertEqual(self.tool('notes',kind='待核实')['命中'],1)
        self.assertNotIn('负责人',self.tool('context'))
        for name in ['statement','activity','progress','question']:
            with self.assertRaises(ValueError):self.tool(name)
        self.desk('revoke')
        with self.assertRaises(ValueError):self.tool('context')

    def test_selected_statement_progress_and_attachment_metadata(self):
        import base64
        self.api('file',id=self.first,name='书单.txt',data=base64.b64encode(b'UNSHARED-CONTENT').decode())
        fid=self.api('task',id=self.first)['files'][0]['id']
        self.share('desc','progress','f'+fid)
        data=self.tool('context')
        self.assertEqual(data['附件清单'],[{'名称':'书单.txt','字节数':16}])
        self.assertNotIn('UNSHARED-CONTENT',str(data))
        self.assertEqual(self.tool('statement')['题面'],'甲正文')
        self.assertEqual(self.tool('progress')['题名'],'甲')
        self.assertEqual(self.tool('notes')['命中'],0)
        self.assertNotIn('共享笔记',data)

    def test_rejects_stale_or_invalid_selection_before_changing_scope(self):
        grant=self.share('n1')
        for items in [[],['desc','desc'],['n999'],['n0'],[{}],['fnotfound'],['chat'],['activity'],list(map(str,range(51)))]:
            with self.assertRaises(ValueError):self.share(*items)
        for fields in [dict(mode='notes'),dict(mode='unknown'),dict(version=0),dict(version=True),dict(expectedGrant='')]:
            with self.assertRaises(ValueError):self.share('n1',**fields)
        self.assertEqual(self.desk('sharing',tid='')['sharing']['grantId'],grant['grantId'])
        self.assertIn('三本书',str(self.tool('context')))
        with self.assertRaises(ValueError):self.share('n1',client='deepseek_api')
        with self.assertRaises(ValueError):self.share('n1',contest=88)

    def test_same_task_permission_replacement_and_stale_window(self):
        self.desk('enable',statement=True)
        old=self.desk('preview',body='统计',route='mcp')['ticket']
        full=self.desk('state')['clients']['deepseek']
        self.assertIn('题面',self.tool('context'))
        narrowed=self.share('n1')
        self.assertFalse(narrowed['seen'] or narrowed['statement'])
        with self.assertRaises(ValueError):self.desk('send',ticket=old)
        with self.assertRaises(ValueError):self.tool('statement')
        for op in ('enable','revoke'):
            with self.assertRaises(ValueError):self.desk(op,expectedGrant=full['grantId'])
        self.desk('enable',expectedGrant=narrowed['grantId'])
        self.assertIn('负责人',self.tool('context'))
        self.assertIsNone(self.desk('state')['clients']['deepseek']['scope'])

    def test_other_clients_and_tasks_do_not_inherit_selections(self):
        self.share('n1')
        self.desk('state',tid=self.second)
        self.assertEqual(self.tool('context')['题名'],'甲')
        with self.assertRaises(ValueError):
            self.p.bridge(dict(client='codex',method='relay_context',args={}),self.p.access['codex'])
        self.desk('enable',tid=self.second)
        self.assertNotIn('三本书',str(self.tool('context')))
        self.p.close()
        with self.assertRaises(ValueError):self.tool('context')

    def test_scope_and_revocation(self):
        with self.assertRaises(ValueError):self.tool('notes')
        self.desk('enable')
        with self.assertRaises(ValueError):self.tool('statement')
        self.assertEqual(self.tool('notes',keyword='其他题')['命中'],0)
        with self.assertRaises(ValueError):self.tool('activity',tid=self.second)
        self.desk('enable',statement=True)
        self.assertEqual(self.tool('statement')['题面'],'甲正文')
        self.assertEqual(self.tool('activity',author='小林')['命中'],2)
        self.desk('enable',tid=self.second)
        self.assertEqual(self.tool('notes')['共享笔记'][0]['记录'],'其他题资料')
        with self.assertRaises(ValueError):self.tool('statement')
        self.desk('revoke',tid=self.second)
        for tool in ('statement','notes','progress','question','activity'):
            with self.assertRaises(ValueError):self.tool(tool)

    def test_inventory_does_not_send_grant_or_expose_credentials(self):
        with patch.dict('os.environ',{'DEEPSEEK_API_KEY':'synthetic-for-test'}),patch('harness.desktop_status',return_value='matched'),patch('subprocess.Popen') as run:
            result=self.desk('connections',tid='')
        run.assert_not_called()
        self.assertTrue(result['available']['deepseek'])
        self.assertEqual(result['desktop'],'matched')
        self.assertTrue(result['keyReady'])
        self.assertNotIn('synthetic-for-test',json.dumps(result))
        self.assertEqual(set(result),{'port','desktop','available','keyReady','windows'})
        self.assertEqual(self.p.links,{})
        self.assertFalse(self.p.running or self.p.inbox)

    def test_only_successful_read_is_shown(self):
        self.desk('enable',expectedLink='')
        with self.assertRaises(ValueError):self.tool('statement')
        self.assertFalse(self.desk('state')['clients']['deepseek']['seen'])
        self.tool('progress')
        self.assertTrue(self.desk('state')['clients']['deepseek']['seen'])
        self.desk('revoke',expectedLink=self.first)
        self.assertFalse(self.desk('state')['clients']['deepseek']['seen'])

    def test_stale_consent_never_changes_another_task(self):
        self.desk('enable',expectedLink='')
        self.desk('enable',tid=self.second,expectedLink=self.first)
        for action in ('revoke','enable'):
            with self.assertRaises(ValueError):self.desk(action,expectedLink=self.first)
        self.assertEqual(self.p.links['deepseek'],self.second)

    def test_join_compatibility_for_v060(self):
        from personal import TeamClient
        with patch.object(TeamClient,'dispatch',return_value={'protected':True,'version':'0.6.0'}):
            TeamClient('https://192.168.1.20:8765')
        with patch.object(TeamClient,'dispatch',return_value={'protected':True,'version':'0.5.0'}):
            with self.assertRaises(ValueError):TeamClient('https://192.168.1.20:8765')

    def test_ticket_snapshot_live_notes_and_one_use(self):
        self.desk('enable')
        ticket=self.desk('preview',route='mcp',notes=True,body='按照小林的共享笔记整理交接')['ticket']
        self.api('note',id=self.first,kind='笔记',body='新增笔记')
        self.desk('send',ticket=ticket)
        question=self.tool('question')
        self.assertEqual(len(question['资料']['共享笔记']),1)
        self.assertEqual(self.tool('notes')['命中'],2)
        self.tool('reply',request_id=question['request_id'],text='收到了')
        with self.assertRaises(ValueError):self.desk('send',ticket=ticket)
        with self.assertRaises(ValueError):self.tool('reply',request_id=question['request_id'],text='再次回复')

    def test_switch_back_invalidates_old_ticket(self):
        self.desk('enable')
        ticket=self.desk('preview',route='mcp',body='查看进度')['ticket']
        self.desk('enable',tid=self.second)
        self.desk('enable')
        with self.assertRaises(ValueError):self.desk('send',ticket=ticket)

    def test_direct_private_reply_and_citation(self):
        ticket=self.desk('preview',route='cli',body='引用 @笔记#1')['ticket']
        with patch('personal.harness_direct.complete',return_value='三本书 [笔记#1]') as mock:
            self.desk('send',ticket=ticket,apiKey='dummy-for-unit-test')
            self.wait()
            data=self.desk('state')['clients']['deepseek']
            self.assertEqual(mock.call_args.args[1]['共享笔记'][0]['记录'],'三本书')
            self.assertEqual(data['messages'][-1]['body'],'三本书 [笔记#1]')
            self.assertNotIn('dummy-for-unit-test',json.dumps(data))
            self.assertFalse(data['linked'])
            self.assertEqual(len(self.api('task',id=self.first)['notes']),1)
            self.assertEqual(self.desk('state',tid=self.second)['clients']['deepseek']['messages'],[])
            preview=self.desk('preview',route='cli',body='继续整理')['packet']
            self.assertEqual(len(preview['近期对话']),2)

    def wait(self):
        for _ in range(100):
            if not self.desk('state')['clients']['deepseek']['running']:return
            time.sleep(.01)
        self.fail('worker timeout')

    def test_stop_inflight(self):
        def pending(prefix,packet,key,emit,stop):
            stop.wait(2)
            raise Stopped()
        with patch('personal.harness_direct.complete',side_effect=pending):
            ticket=self.desk('preview',route='cli',body='分享')['ticket']
            self.desk('send',ticket=ticket,apiKey='dummy-for-unit-test')
            self.desk('stop')
            self.wait()
            self.assertEqual(self.desk('state')['clients']['deepseek']['messages'][-1]['kind'],'stopped')


class HeadlessTests(unittest.TestCase):
    def test_only_final_visible_text_is_admitted(self):
        stream=b'{"type":"reasoning","text":"hidden"}\n{"type":"text","text":"repeat"}\n'
        final=b'{"type":"final","reason":{"kind":"completed"},"text":"ok"}'
        self.assertEqual(harness_direct.parse_answer(stream+final,0),'ok')
        for raw in (stream,b'{}',b'{"type":"error","message":"secret"}',final.replace(b'completed',b'cancelled')):
            with self.assertRaises(ValueError) as ex:harness_direct.parse_answer(raw,0)
            self.assertNotIn('secret',str(ex.exception))
        with self.assertRaises(ValueError):harness_direct.parse_answer(final,1)

    def test_no_credential_inheritance_or_configuration_injection(self):
        with patch.dict('os.environ',{'DEEPSEEK_API_KEY':'dummy','DEEPSEEK_BASE_URL':'https://invalid',
                            'DSH_HOME':'elsewhere','NODE_OPTIONS':'ignored','RELAY_TEST_KEY':'private'}):
            env=harness_direct.environment(['dsh'],'sandbox')
            for k in ('DEEPSEEK_API_KEY','DEEPSEEK_BASE_URL','NODE_OPTIONS','RELAY_TEST_KEY'):
                self.assertNotIn(k,env)
            self.assertNotEqual(env['DSH_HOME'],'elsewhere')
        with self.assertRaises(ValueError):harness_direct.overlay('not a profile')

    def test_stopped_before_invocation(self):
        stop=threading.Event()
        stop.set()
        with self.assertRaises(Stopped):
            harness_direct.complete(None,{},None,None,stop)
