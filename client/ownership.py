"""Assignees have equal standing. Keep owner as a first-name mirror for old readers."""

def names(task):
    if 'owners' in task:
        return task['owners']
    return [task['owner']] if task.get('owner') else []


def label(task):
    return '、'.join(names(task)) or '待认领'


def put(task, members):
    task['owners'] = list(members)
    task['owner'] = members[0] if members else ''


def changes(old, requested, eligible):
    if not isinstance(requested, list) or len(requested) > 60:
        raise ValueError('请提交队员列表，最多 60 人')
    if any(not isinstance(x, str) or not x or len(x) > 24 for x in requested):
        raise ValueError('队员名称无效')
    if len(set(requested)) != len(requested):
        raise ValueError('请勿重复添加同一队员')
    added = [x for x in requested if x not in old]
    removed = [x for x in old if x not in requested]
    if any(x not in eligible for x in added):
        raise ValueError('只能添加已启用的队长和队员')
    return added, removed


def review(task, requested, eligible):
    old = task.get('reviewers', [])
    added, removed = changes(old, requested, eligible)
    task['reviewers'] = [x for x in old if x in requested] + added
    events = []
    if added:
        events.append('标记已复核 · ' + '、'.join(added))
    if removed:
        events.append('撤销复核标记 · ' + '、'.join(removed))
    return '，'.join(events)


def assign(task, requested, eligible):
    old = names(task)
    added, removed = changes(old, requested, eligible)
    if not added and not removed:
        return ''
    # Preserve previous order, even when a roster is submitted alphabetically.
    put(task, [x for x in old if x in requested] + added)
    if not requested:
        task['status'] = '待认领'
    elif task['status'] == '待认领':
        task['status'] = '进行中'
    events = []
    if added:
        events.append('添加认领人 ' + '、'.join(added))
    if removed:
        events.append('移除认领人 ' + '、'.join(removed))
    if not requested:
        events.append('放回待认领列表')
    return '，'.join(events)
