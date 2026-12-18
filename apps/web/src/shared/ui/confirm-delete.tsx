import { Modal, Typography } from "antd";
import type { JSX } from "react";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";

const CONFIRM_BUTTON = { danger: true, "data-action": "confirm-delete" } as const;

export function ConfirmDelete(props: {
  readonly title: string | undefined;
  readonly body: string;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <Modal
      open={props.title !== undefined}
      title={t("confirmDelete.title", { title: props.title ?? "" })}
      okText={t("confirmDelete.confirm")}
      cancelText={t("confirmDelete.cancel")}
      okButtonProps={CONFIRM_BUTTON}
      centered
      destroyOnHidden
      onOk={props.onConfirm}
      onCancel={props.onCancel}
    >
      <Typography.Paragraph type="secondary">{props.body}</Typography.Paragraph>
    </Modal>
  );
}
