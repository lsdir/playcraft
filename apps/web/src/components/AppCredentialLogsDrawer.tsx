import {
  type ActionType,
  type ProColumns,
  ProTable,
} from "@ant-design/pro-components";
import type {
  AppCredentialItem,
  AppCredentialLogItem,
  AppCredentialLogOutcome,
} from "@pc/shared";
import { App as AntdApp, Drawer, Tag, Typography } from "antd";
import { useEffect, useRef } from "react";
import { fetchAppCredentialLogs } from "../api/appCredentials.ts";
import { resolveApiErrorMessage } from "../api/errorMessage.ts";
import { useI18n } from "../preferences/I18nContext.tsx";

const { Text } = Typography;

const OUTCOME_TAG_COLOR: Record<AppCredentialLogOutcome, string> = {
  succeeded: "success",
  forbidden: "warning",
  rate_limited: "orange",
  failed: "error",
};

export interface AppCredentialLogsDrawerProps {
  readonly credential: AppCredentialItem | null;
  readonly onClose: () => void;
}

export function AppCredentialLogsDrawer({
  credential,
  onClose,
}: AppCredentialLogsDrawerProps) {
  const { t } = useI18n();
  const { message } = AntdApp.useApp();
  const actionRef = useRef<ActionType | undefined>(undefined);

  useEffect(() => {
    if (credential) {
      void actionRef.current?.reloadAndRest?.();
    }
  }, [credential]);

  const columns: ProColumns<AppCredentialLogItem>[] = [
    {
      title: t("appCredentials.logs.col.createdAt"),
      dataIndex: "createdAt",
      valueType: "dateTime",
      search: false,
      width: 175,
    },
    {
      title: t("appCredentials.logs.col.playbookCode"),
      dataIndex: "playbookCode",
      width: 160,
      ellipsis: true,
      render: (_, record) =>
        record.playbookCode ? <Text code>{record.playbookCode}</Text> : "-",
    },
    {
      title: t("appCredentials.logs.col.outcome"),
      dataIndex: "outcome",
      valueType: "select",
      width: 110,
      valueEnum: {
        succeeded: {
          text: t("appCredentials.logs.outcome.succeeded"),
          status: "Success",
        },
        forbidden: {
          text: t("appCredentials.logs.outcome.forbidden"),
          status: "Warning",
        },
        rate_limited: {
          text: t("appCredentials.logs.outcome.rate_limited"),
          status: "Warning",
        },
        failed: {
          text: t("appCredentials.logs.outcome.failed"),
          status: "Error",
        },
      },
      render: (_, record) => (
        <Tag color={OUTCOME_TAG_COLOR[record.outcome]}>
          {t(`appCredentials.logs.outcome.${record.outcome}`)}
        </Tag>
      ),
    },
    {
      title: t("appCredentials.logs.col.statusCode"),
      dataIndex: "statusCode",
      search: false,
      width: 86,
      render: (_, record) => <Text code>{record.statusCode}</Text>,
    },
    {
      title: t("appCredentials.logs.col.duration"),
      dataIndex: "durationMs",
      search: false,
      width: 90,
      render: (_, record) => `${record.durationMs} ms`,
    },
    {
      title: t("appCredentials.logs.col.errorCode"),
      dataIndex: "errorCode",
      search: false,
      width: 160,
      ellipsis: true,
      render: (_, record) =>
        record.errorCode ? <Text type="danger">{record.errorCode}</Text> : "-",
    },
    {
      title: t("appCredentials.logs.col.traceId"),
      dataIndex: "traceId",
      width: 180,
      ellipsis: true,
      render: (_, record) =>
        record.traceId ? (
          <Text code copyable={{ text: record.traceId }}>
            {record.traceId}
          </Text>
        ) : (
          "-"
        ),
    },
    {
      title: t("appCredentials.logs.col.ip"),
      dataIndex: "ip",
      search: false,
      width: 120,
      render: (_, record) => record.ip || "-",
    },
  ];

  return (
    <Drawer
      title={
        credential
          ? t("appCredentials.logs.drawerTitle", { name: credential.name })
          : t("appCredentials.action.logs")
      }
      open={Boolean(credential)}
      onClose={onClose}
      width={920}
      destroyOnClose
    >
      {credential && (
        <ProTable<AppCredentialLogItem>
          rowKey="id"
          actionRef={actionRef}
          columns={columns}
          scroll={{ x: "max-content" }}
          search={{ labelWidth: "auto" }}
          options={{ density: false, fullScreen: false, setting: false }}
          pagination={{ defaultPageSize: 20, showSizeChanger: true }}
          request={async (params) => {
            try {
              const data = await fetchAppCredentialLogs(credential.id, {
                outcome: params.outcome as AppCredentialLogOutcome | undefined,
                playbookCode:
                  typeof params.playbookCode === "string"
                    ? params.playbookCode
                    : undefined,
                traceId:
                  typeof params.traceId === "string"
                    ? params.traceId
                    : undefined,
                page: params.current,
                pageSize: params.pageSize,
              });
              return {
                data: data.items,
                total: data.total,
                success: true,
              };
            } catch (error) {
              message.error(
                resolveApiErrorMessage(error, t, "err.REQUEST_FAILED"),
              );
              return {
                data: [],
                total: 0,
                success: false,
              };
            }
          }}
        />
      )}
    </Drawer>
  );
}
