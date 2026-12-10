import { Layout, Typography } from "antd";

const { Header, Content } = Layout;
const { Title, Paragraph } = Typography;

export function App() {
  return (
    <Layout style={{ minHeight: "100vh" }}>
      <Header style={{ display: "flex", alignItems: "center" }}>
        <Title level={4} style={{ color: "#fff", margin: 0 }}>
          agentic-function
        </Title>
      </Header>
      <Content style={{ padding: 24 }}>
        <Paragraph>Console initialized.</Paragraph>
      </Content>
    </Layout>
  );
}
