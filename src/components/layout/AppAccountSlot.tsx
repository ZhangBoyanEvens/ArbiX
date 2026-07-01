import { LoginOutlined, LogoutOutlined, UserOutlined } from '@ant-design/icons'
import { Avatar, Button, Dropdown, Skeleton, Space, Typography } from 'antd'
import type { MenuProps } from 'antd'
import { useAppAuth } from '../../auth'

export function AppAccountSlot() {
  const { isLoaded, isSignedIn, user, signIn, signOut } = useAppAuth()

  if (!isLoaded) {
    return (
      <Skeleton.Button
        active
        size="small"
        shape="round"
        className="app-account-slot__skeleton"
      />
    )
  }

  if (!isSignedIn || !user) {
    return (
      <Button
        type="default"
        icon={<LoginOutlined />}
        onClick={signIn}
        aria-label="Sign in"
      >
        Sign in
      </Button>
    )
  }

  const menuItems: MenuProps['items'] = [
    {
      key: 'profile',
      disabled: true,
      label: (
        <Space direction="vertical" size={0} className="app-account-slot__profile">
          <Typography.Text strong>{user.displayName}</Typography.Text>
          {user.email ? (
            <Typography.Text type="secondary" className="app-account-slot__email">
              {user.email}
            </Typography.Text>
          ) : null}
        </Space>
      ),
    },
    { type: 'divider' },
    {
      key: 'sign-out',
      icon: <LogoutOutlined />,
      label: 'Sign out',
      onClick: () => signOut(),
    },
  ]

  const avatarFallback = user.displayName.trim().charAt(0).toUpperCase() || 'U'

  return (
    <Dropdown
      menu={{ items: menuItems }}
      trigger={['click']}
      placement="bottomRight"
      arrow={{ pointAtCenter: true }}
    >
      <Button type="text" className="app-account-slot__trigger" aria-label="Account menu">
        <Space size="small">
          <Avatar
            size="small"
            src={user.imageUrl ?? undefined}
            icon={!user.imageUrl ? <UserOutlined /> : undefined}
          >
            {!user.imageUrl ? avatarFallback : null}
          </Avatar>
          <Typography.Text className="app-account-slot__name">
            {user.displayName}
          </Typography.Text>
        </Space>
      </Button>
    </Dropdown>
  )
}
